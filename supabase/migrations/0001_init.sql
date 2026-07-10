-- ============================================================================
-- Free Agent Mission Control — Initial Schema
-- Postgres 15 / Supabase. All tables RLS-enabled.
--
-- ORDERING CONTRACT (fixes SQLSTATE 42P01 on fresh projects):
--   1. extensions + enums
--   2. generic trigger helpers (no table references)
--   3. plans → profiles  (tables that helper functions depend on)
--   4. is_admin()        (language sql — body is validated at CREATE time,
--                         so profiles MUST already exist)
--   5. RLS policies that call is_admin(), and everything downstream
--   6. signup trigger LAST among auth objects (after every table it writes)
--
-- Secret tables (broker_tokens_encrypted, provider_keys_encrypted) have NO
-- policies for authenticated users: service-role access only.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------- enums ----
create type user_status      as enum ('pending','approved','disabled');
create type user_role        as enum ('admin','trader','coach','student','beta','affiliate');
create type asset_class      as enum ('futures','stocks','options','crypto','forex');
create type signal_mode      as enum ('signal_only','balanced','strict','luna_review','custom');
create type signal_status    as enum ('received','normalized','enriched','scored','awaiting_approval','approved','rejected','delayed','blocked','expired','paper_routed','live_routed','failed');
create type decision_type    as enum ('approve_live','paper','reject','delay');
create type order_status     as enum ('pending_approval','approved','sent','accepted','rejected','filled','partially_filled','cancelled','failed','paper_filled');
create type check_status     as enum ('pass','warning','block','skipped','unknown');
create type risk_grade       as enum ('A','B','C','D','F');
create type kill_scope       as enum ('user','broker','strategy','global');
create type notif_type       as enum ('signal_received','signal_blocked','approval_required','trade_approved','trade_sent','trade_filled','trade_rejected','risk_rule_triggered','broker_disconnected','api_key_expired','daily_loss_warning','economic_event_warning','system');
create type provider_domain  as enum ('market_data','news','economic_calendar','insider_activity','ai');
create type broker_id        as enum ('paper','mock','alpaca','ninjatrader','tradestation','tradovate','ibkr','crypto_exchange','robinhood');

-- ------------------------------------------- generic helpers (no tables) ---
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;

-- ---------------------------------------------------------------- plans ----
create table public.plans (
  id            text primary key,                  -- 'recruit','field_agent','operative','command'
  name          text not null,
  price_cents   int  not null default 0,
  max_strategies int not null default 1,
  ai_calls_per_day int not null default 0,
  provider_calls_per_day int not null default 50,
  allow_live_trading boolean not null default false,
  allow_shared_keys  boolean not null default false, -- Free Agent-owned provider keys
  features      jsonb not null default '{}',
  created_at    timestamptz not null default now()
);
alter table public.plans enable row level security;
create policy plans_read on public.plans for select to authenticated using (true);

insert into public.plans (id,name,price_cents,max_strategies,ai_calls_per_day,provider_calls_per_day,allow_live_trading,allow_shared_keys) values
 ('recruit','Recruit',0,1,0,50,false,false),
 ('field_agent','Field Agent',2900,5,25,500,false,false),
 ('operative','Operative',7900,999,200,5000,true,true),
 ('command','Command',19900,999,1000,20000,true,true);

-- ------------------------------------------------------------- profiles ----
-- Created BEFORE is_admin(): the sql-language helper below references this
-- table and Postgres validates its body at creation time.
create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null,
  display_name  text,
  role          user_role  not null default 'trader',
  status        user_status not null default 'pending',
  plan_id       text not null default 'recruit' references public.plans(id),
  live_trading_enabled boolean not null default false,
  enabled_asset_classes asset_class[] not null default '{}',
  default_mode  signal_mode not null default 'balanced',
  timezone      text not null default 'America/New_York',
  terms_accepted_at timestamptz,
  terms_version text,
  risk_disclosure_accepted_at timestamptz,
  onboarding_step int not null default 0,
  invite_code_used text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.profiles enable row level security;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();

-- --------------------------------------------------------------- is_admin --
-- Depends on public.profiles (created above). Every is_admin()-based policy
-- appears AFTER this point.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.role = 'admin' and p.status = 'approved');
$$;

-- ---------------------------------------------------- profiles policies ----
create policy profiles_own_read   on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy profiles_own_update on public.profiles for update using (id = auth.uid())
  with check (
    id = auth.uid()
    -- privileged columns can only be changed via service role / admin function:
    and role = (select role from public.profiles where id = auth.uid())
    and status = (select status from public.profiles where id = auth.uid())
    and plan_id = (select plan_id from public.profiles where id = auth.uid())
    and live_trading_enabled = (select live_trading_enabled from public.profiles where id = auth.uid())
  );
create policy profiles_admin_update on public.profiles for update using (public.is_admin());

-- ----------------------------------------------------------- invite codes --
create table public.invite_codes (
  code        text primary key,
  plan_id     text references public.plans(id),
  max_uses    int not null default 1,
  used_count  int not null default 0,
  expires_at  timestamptz,
  created_by  uuid references public.profiles(id),
  created_at  timestamptz not null default now()
);
alter table public.invite_codes enable row level security;
create policy invites_admin on public.invite_codes for all using (public.is_admin());

-- --------------------------------------------------- tradingview webhooks --
create table public.tradingview_webhooks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  secret      text not null unique,
  active      boolean not null default true,
  rate_limit_per_min int not null default 60,
  created_at  timestamptz not null default now(),
  rotated_at  timestamptz
);
create index twh_user_idx on public.tradingview_webhooks(user_id);
alter table public.tradingview_webhooks enable row level security;
create policy twh_own on public.tradingview_webhooks for select using (user_id = auth.uid() or public.is_admin());

create table public.webhook_logs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references public.profiles(id) on delete set null,
  webhook_id   uuid references public.tradingview_webhooks(id) on delete set null,
  received_at  timestamptz not null default now(),
  source_ip    text,
  status       text not null,                 -- accepted | rejected_secret | rejected_schema | duplicate | rate_limited | error
  error_detail text,
  raw_payload  jsonb,
  dedupe_hash  text
);
create index whl_user_time_idx on public.webhook_logs(user_id, received_at desc);
alter table public.webhook_logs enable row level security;
create policy whl_own on public.webhook_logs for select using (user_id = auth.uid() or public.is_admin());

-- ------------------------------------------------------------ strategies ---
create table public.strategies (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references public.profiles(id) on delete cascade, -- null = global template
  name        text not null,
  asset_class asset_class not null,
  is_template boolean not null default false,
  description text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index strat_user_idx on public.strategies(user_id);
alter table public.strategies enable row level security;
create trigger strat_touch before update on public.strategies for each row execute function public.touch_updated_at();
create policy strat_own on public.strategies for all
  using (user_id = auth.uid() or (is_template and user_id is null) or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

create table public.user_strategy_settings (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  strategy_id uuid not null references public.strategies(id) on delete cascade,
  mode_override signal_mode,
  max_trades_per_day int,
  live_execution_enabled boolean not null default false,
  cooldown_minutes_after_loss int,
  settings    jsonb not null default '{}',
  unique (user_id, strategy_id)
);
alter table public.user_strategy_settings enable row level security;
create policy uss_own on public.user_strategy_settings for all
  using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid());

-- ------------------------------------------------------------ risk rules ---
create table public.risk_rules (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null unique references public.profiles(id) on delete cascade,
  max_trades_per_day int not null default 5,
  max_trades_per_strategy int not null default 3,
  max_daily_loss numeric(14,2) not null default 500,
  max_risk_per_trade numeric(14,2) not null default 200,
  max_position_size int not null default 2,           -- contracts / 100-share lots / lots
  cooldown_after_loss_min int not null default 15,
  cooldown_after_win_streak int,                       -- wins before optional cooldown
  block_duplicates boolean not null default true,
  block_news_window boolean not null default true,
  news_window_before_min int not null default 30,
  news_window_after_min int not null default 15,
  avoid_earnings boolean not null default true,
  avoid_low_volume_options boolean not null default true,
  max_bid_ask_spread_pct numeric(6,2) not null default 10,
  require_trend_alignment boolean not null default false,
  require_volume_confirmation boolean not null default false,
  approval_only boolean not null default true,          -- false => live allowed (still gated by profile flag)
  require_second_confirmation boolean not null default true,
  custom_toggles jsonb not null default '{}',
  updated_at  timestamptz not null default now()
);
alter table public.risk_rules enable row level security;
create trigger rr_touch before update on public.risk_rules for each row execute function public.touch_updated_at();
create policy rr_own on public.risk_rules for all
  using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid());

-- ---------------------------------------------------------- signup trigger --
-- Defined only now, after profiles + tradingview_webhooks + risk_rules all
-- exist (it inserts into all three).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  insert into public.tradingview_webhooks (user_id, secret)
    values (new.id, replace(replace(encode(gen_random_bytes(24), 'base64'), '/', '_'), '+', '-'));
  insert into public.risk_rules (user_id) values (new.id);
  return new;
end; $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- --------------------------------------------------------------- signals ---
create table public.signals (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  webhook_log_id uuid references public.webhook_logs(id),
  strategy_id  uuid references public.strategies(id),
  asset_class  asset_class not null,
  symbol       text not null,
  side         text,                                    -- BUY | SELL | BULLISH | BEARISH
  status       signal_status not null default 'received',
  mode         signal_mode not null,
  raw_payload  jsonb not null,
  normalized   jsonb,                                   -- NormalizedSignal object
  warnings     text[] not null default '{}',
  dedupe_hash  text not null,
  expires_at   timestamptz,
  delayed_until timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index signals_dedupe_idx on public.signals(user_id, dedupe_hash);
create index signals_user_status_idx on public.signals(user_id, status, created_at desc);
create index signals_user_time_idx on public.signals(user_id, created_at desc);
alter table public.signals enable row level security;
create trigger sig_touch before update on public.signals for each row execute function public.touch_updated_at();
create policy sig_own_read on public.signals for select using (user_id = auth.uid() or public.is_admin());

create table public.signal_context_snapshots (
  id          uuid primary key default gen_random_uuid(),
  signal_id   uuid not null references public.signals(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  symbol      text not null,
  quote       jsonb, trend jsonb, news jsonb, economic_events jsonb,
  insider     jsonb, earnings jsonb, options_liquidity jsonb, volatility jsonb,
  degraded    boolean not null default false,
  providers_used jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index scs_signal_idx on public.signal_context_snapshots(signal_id);
create index scs_symbol_time_idx on public.signal_context_snapshots(symbol, created_at desc);
alter table public.signal_context_snapshots enable row level security;
create policy scs_own on public.signal_context_snapshots for select using (user_id = auth.uid() or public.is_admin());

create table public.rule_checks (
  id          uuid primary key default gen_random_uuid(),
  signal_id   uuid not null references public.signals(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  name        text not null,
  status      check_status not null,
  points      int not null default 0,
  detail      text,
  created_at  timestamptz not null default now()
);
create index rc_signal_idx on public.rule_checks(signal_id);
alter table public.rule_checks enable row level security;
create policy rc_own on public.rule_checks for select using (user_id = auth.uid() or public.is_admin());

create table public.trade_scores (
  id          uuid primary key default gen_random_uuid(),
  signal_id   uuid not null unique references public.signals(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  score       int not null,
  grade       risk_grade not null,
  blocked     boolean not null default false,
  block_reasons text[] not null default '{}',
  breakdown   jsonb not null,                         -- [{name, status, points, detail}]
  created_at  timestamptz not null default now()
);
alter table public.trade_scores enable row level security;
create policy ts_own on public.trade_scores for select using (user_id = auth.uid() or public.is_admin());

create table public.luna_summaries (
  id          uuid primary key default gen_random_uuid(),
  signal_id   uuid references public.signals(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  kind        text not null default 'mission_briefing', -- mission_briefing | daily_debrief | trade_review
  provider    text not null,                            -- openai | claude | gemini | mock | fallback
  summary     text not null,
  risk_level  text,
  recommended_user_action text,
  warnings    text[] not null default '{}',
  plain_english_reason text,
  raw_response jsonb,
  tokens_in   int, tokens_out int, cost_usd numeric(10,6),
  created_at  timestamptz not null default now()
);
create index luna_signal_idx on public.luna_summaries(signal_id);
alter table public.luna_summaries enable row level security;
create policy luna_own on public.luna_summaries for select using (user_id = auth.uid() or public.is_admin());

-- ------------------------------------------------------------- decisions ---
create table public.trade_decisions (
  id          uuid primary key default gen_random_uuid(),
  signal_id   uuid not null references public.signals(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  decision    decision_type not null,
  params      jsonb not null default '{}',              -- chosen contract, qty override, delay minutes
  decided_at  timestamptz not null default now(),
  client_info jsonb
);
create index td_signal_idx on public.trade_decisions(signal_id);
create index td_user_time_idx on public.trade_decisions(user_id, decided_at desc);
alter table public.trade_decisions enable row level security;
create policy td_own_read on public.trade_decisions for select using (user_id = auth.uid() or public.is_admin());

-- --------------------------------------------------------------- brokers ---
create table public.broker_connections (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  broker      broker_id not null,
  label       text,
  environment text not null default 'paper',            -- paper | live
  status      text not null default 'disconnected',     -- connected | disconnected | error | expired
  last_checked_at timestamptz,
  last_error  text,
  default_for_asset_classes asset_class[] not null default '{}',
  bridge_token text,                                     -- NT8 bridge only
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, broker, environment)
);
create index bc_user_idx on public.broker_connections(user_id);
alter table public.broker_connections enable row level security;
create trigger bc_touch before update on public.broker_connections for each row execute function public.touch_updated_at();
create policy bc_own on public.broker_connections for select using (user_id = auth.uid() or public.is_admin());
create policy bc_own_del on public.broker_connections for delete using (user_id = auth.uid());
-- inserts/updates via edge function (service role) so credentials never transit client-writable rows

create table public.broker_accounts (
  id            uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.broker_connections(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  broker_account_id text not null,
  nickname      text,
  currency      text default 'USD',
  buying_power  numeric(16,2),
  equity        numeric(16,2),
  synced_at     timestamptz,
  unique (connection_id, broker_account_id)
);
alter table public.broker_accounts enable row level security;
create policy ba_own on public.broker_accounts for select using (user_id = auth.uid() or public.is_admin());

-- SECRETS: no authenticated policies. Service role only.
create table public.broker_tokens_encrypted (
  id            uuid primary key default gen_random_uuid(),
  connection_id uuid not null unique references public.broker_connections(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  ciphertext    text not null,   -- base64(iv || aes-256-gcm(payload))
  key_version   int not null default 1,
  expires_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.broker_tokens_encrypted enable row level security; -- intentionally no policies

create table public.provider_keys_encrypted (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  domain      provider_domain not null,
  provider    text not null,                            -- 'finnhub','openai',...
  ciphertext  text not null,
  key_version int not null default 1,
  created_at  timestamptz not null default now(),
  unique (user_id, domain, provider)
);
alter table public.provider_keys_encrypted enable row level security; -- intentionally no policies

-- ---------------------------------------------------------------- orders ---
create table public.paper_trades (
  id          uuid primary key default gen_random_uuid(),
  signal_id   uuid not null references public.signals(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  asset_class asset_class not null,
  symbol      text not null,
  side        text not null,
  quantity    numeric(16,6) not null,
  entry_price numeric(16,6) not null,
  stop_price  numeric(16,6),
  target_price numeric(16,6),
  fill_price  numeric(16,6) not null,
  slippage    numeric(16,6) not null default 0,
  status      order_status not null default 'paper_filled',
  closed_at   timestamptz,
  exit_price  numeric(16,6),
  pnl         numeric(14,2),
  created_at  timestamptz not null default now()
);
create index pt_user_time_idx on public.paper_trades(user_id, created_at desc);
alter table public.paper_trades enable row level security;
create policy pt_own on public.paper_trades for select using (user_id = auth.uid() or public.is_admin());
create policy pt_own_upd on public.paper_trades for update using (user_id = auth.uid()); -- allow manual close

create table public.live_orders (
  id            uuid primary key default gen_random_uuid(),
  signal_id     uuid not null references public.signals(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  connection_id uuid not null references public.broker_connections(id),
  broker        broker_id not null,
  broker_order_id text,
  asset_class   asset_class not null,
  symbol        text not null,           -- broker-mapped symbol
  side          text not null,
  quantity      numeric(16,6) not null,
  order_type    text not null default 'market',
  limit_price   numeric(16,6),
  stop_price    numeric(16,6),
  target_price  numeric(16,6),
  status        order_status not null default 'approved',
  filled_qty    numeric(16,6) not null default 0,
  avg_fill_price numeric(16,6),
  preview       jsonb,
  last_broker_payload jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index lo_user_time_idx on public.live_orders(user_id, created_at desc);
create index lo_status_idx on public.live_orders(status) where status in ('sent','accepted','partially_filled');
create unique index lo_signal_once_idx on public.live_orders(signal_id)
  where status not in ('rejected','cancelled','failed');   -- one active order per signal
alter table public.live_orders enable row level security;
create trigger lo_touch before update on public.live_orders for each row execute function public.touch_updated_at();
create policy lo_own on public.live_orders for select using (user_id = auth.uid() or public.is_admin());

create table public.order_events (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.live_orders(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  event       text not null,           -- created | validated | previewed | sent | accepted | fill | partial_fill | reject | cancel | error | bridge_ack
  detail      jsonb,
  created_at  timestamptz not null default now()
);
create index oe_order_idx on public.order_events(order_id, created_at);
alter table public.order_events enable row level security;
create policy oe_own on public.order_events for select using (user_id = auth.uid() or public.is_admin());

-- NT8 bridge queue: rows consumed by the NinjaTrader add-on
create table public.bridge_orders (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.live_orders(id) on delete cascade,
  connection_id uuid not null references public.broker_connections(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  payload       jsonb not null,          -- {symbol, side, qty, orderType, stop, target}
  status        text not null default 'queued',  -- queued | delivered | acked | rejected | expired
  delivered_at  timestamptz,
  acked_at      timestamptz,
  ack_detail    jsonb,
  created_at    timestamptz not null default now()
);
create index bo_conn_status_idx on public.bridge_orders(connection_id, status);
alter table public.bridge_orders enable row level security;
create policy bo_own on public.bridge_orders for select using (user_id = auth.uid() or public.is_admin());

-- --------------------------------------------------------- intel storage ---
create table public.economic_events (
  id          uuid primary key default gen_random_uuid(),
  source      text not null,
  country     text,
  event       text not null,
  impact      text,                       -- low | medium | high
  event_time  timestamptz not null,
  actual text, forecast text, previous text,
  fetched_at  timestamptz not null default now(),
  unique (source, event, event_time)
);
create index ee_time_idx on public.economic_events(event_time);
alter table public.economic_events enable row level security;
create policy ee_read on public.economic_events for select to authenticated using (true);

create table public.news_items (
  id          uuid primary key default gen_random_uuid(),
  source      text not null,
  symbol      text,
  headline    text not null,
  url         text,
  sentiment   text,
  published_at timestamptz,
  fetched_at  timestamptz not null default now(),
  unique (source, headline, published_at)
);
create index ni_symbol_time_idx on public.news_items(symbol, published_at desc);
alter table public.news_items enable row level security;
create policy ni_read on public.news_items for select to authenticated using (true);

create table public.insider_activity (
  id          uuid primary key default gen_random_uuid(),
  source      text not null,
  symbol      text not null,
  insider_name text,
  relationship text,
  transaction_type text,                  -- buy | sell
  shares numeric(16,2), value_usd numeric(16,2),
  filed_at    timestamptz,
  fetched_at  timestamptz not null default now()
);
create index ia_symbol_idx on public.insider_activity(symbol, filed_at desc);
alter table public.insider_activity enable row level security;
create policy ia_read on public.insider_activity for select to authenticated using (true);

create table public.provider_cache (
  cache_key   text primary key,           -- domain:provider:method:args-hash
  payload     jsonb not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index pc_exp_idx on public.provider_cache(expires_at);
alter table public.provider_cache enable row level security; -- service role only

-- ---------------------------------------------------------- usage & cost ---
create table public.provider_usage_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references public.profiles(id) on delete set null,
  domain      provider_domain not null,
  provider    text not null,
  method      text not null,
  cached      boolean not null default false,
  ok          boolean not null default true,
  latency_ms  int,
  created_at  timestamptz not null default now()
);
create index pul_user_time_idx on public.provider_usage_logs(user_id, created_at desc);
alter table public.provider_usage_logs enable row level security;
create policy pul_admin on public.provider_usage_logs for select using (public.is_admin());

create table public.ai_usage_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references public.profiles(id) on delete set null,
  provider    text not null,
  purpose     text not null,
  tokens_in   int not null default 0,
  tokens_out  int not null default 0,
  cost_usd    numeric(10,6) not null default 0,
  ok          boolean not null default true,
  created_at  timestamptz not null default now()
);
create index aul_user_time_idx on public.ai_usage_logs(user_id, created_at desc);
alter table public.ai_usage_logs enable row level security;
create policy aul_own on public.ai_usage_logs for select using (user_id = auth.uid() or public.is_admin());

create table public.rate_limits (
  scope       text not null,              -- 'webhook' | 'ai' | 'provider' | 'decision'
  key         text not null,              -- user id / webhook secret hash
  window_start timestamptz not null,
  count       int not null default 0,
  primary key (scope, key, window_start)
);
alter table public.rate_limits enable row level security; -- service role only

-- -------------------------------------------------------- notifications ----
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  type        notif_type not null,
  severity    text not null default 'info', -- info | warning | critical
  title       text not null,
  body        text,
  signal_id   uuid references public.signals(id) on delete cascade,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index notif_user_unread_idx on public.notifications(user_id, created_at desc) where read_at is null;
alter table public.notifications enable row level security;
create policy notif_own on public.notifications for select using (user_id = auth.uid());
create policy notif_own_upd on public.notifications for update using (user_id = auth.uid());

create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create policy push_own on public.push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------- kill switches --
create table public.kill_switches (
  id          uuid primary key default gen_random_uuid(),
  scope       kill_scope not null,
  user_id     uuid references public.profiles(id) on delete cascade,   -- null for global
  broker      broker_id,
  strategy_id uuid references public.strategies(id) on delete cascade,
  active      boolean not null default true,
  reason      text,
  activated_by uuid references public.profiles(id),
  created_at  timestamptz not null default now(),
  deactivated_at timestamptz
);
create index ks_active_idx on public.kill_switches(scope, active) where active;
alter table public.kill_switches enable row level security;
create policy ks_own_read on public.kill_switches for select using (user_id = auth.uid() or public.is_admin());
create policy ks_own_insert on public.kill_switches for insert
  with check ((user_id = auth.uid() and scope in ('user','broker','strategy')) or public.is_admin());
create policy ks_own_update on public.kill_switches for update
  using ((user_id = auth.uid() and scope <> 'global') or public.is_admin());

-- ----------------------------------------------------------- audit trail ---
create table public.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references public.profiles(id) on delete set null,
  actor       text not null default 'system',   -- system | user | admin | webhook | broker
  action      text not null,
  entity      text,
  entity_id   uuid,
  detail      jsonb,
  created_at  timestamptz not null default now()
);
create index al_user_time_idx on public.audit_logs(user_id, created_at desc);
create index al_entity_idx on public.audit_logs(entity, entity_id);
alter table public.audit_logs enable row level security;
create policy al_own_read on public.audit_logs for select using (user_id = auth.uid() or public.is_admin());
-- append-only: no update/delete policies for anyone (service role bypasses by design)

create table public.admin_actions (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid not null references public.profiles(id),
  action      text not null,
  target_user uuid references public.profiles(id),
  detail      jsonb,
  created_at  timestamptz not null default now()
);
alter table public.admin_actions enable row level security;
create policy aa_admin on public.admin_actions for select using (public.is_admin());

-- ------------------------------------------------------------ realtime -----
alter publication supabase_realtime add table public.signals;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.live_orders;
