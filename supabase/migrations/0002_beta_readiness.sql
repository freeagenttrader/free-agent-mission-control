-- ============================================================================
-- 0002 — Beta readiness: invite-code redemption, scheduled jobs, atomic
-- rate limiter, terms versioning support.
-- ============================================================================

-- ------------------------------------------------ 1. invite code redemption --
-- Signup trigger now redeems an invite code passed in auth metadata:
-- valid code => instant approval + plan assignment (skips admin queue).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_code text := new.raw_user_meta_data ->> 'invite_code';
  v_invite public.invite_codes%rowtype;
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  insert into public.tradingview_webhooks (user_id, secret)
    values (new.id, replace(replace(encode(gen_random_bytes(24), 'base64'), '/', '_'), '+', '-'));
  insert into public.risk_rules (user_id) values (new.id);

  if v_code is not null and v_code <> '' then
    select * into v_invite from public.invite_codes
      where code = v_code
        and used_count < max_uses
        and (expires_at is null or expires_at > now())
      for update;
    if found then
      update public.invite_codes set used_count = used_count + 1 where code = v_invite.code;
      update public.profiles set
        status = 'approved',
        plan_id = coalesce(v_invite.plan_id, 'recruit'),
        invite_code_used = v_invite.code
      where id = new.id;
    end if;
    -- invalid code: account stays 'pending' (normal admin approval path)
  end if;
  return new;
end; $$;

-- --------------------------------------------------- 2. atomic rate limiter --
-- Single-statement upsert-increment: no read-then-write race under burst load.
create or replace function public.bump_rate_limit(p_scope text, p_key text, p_window_sec int)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_sec) * p_window_sec);
  v_count int;
begin
  insert into public.rate_limits (scope, key, window_start, count)
  values (p_scope, p_key, v_window, 1)
  on conflict (scope, key, window_start)
  do update set count = public.rate_limits.count + 1
  returning count into v_count;
  return v_count;
end; $$;
revoke all on function public.bump_rate_limit(text, text, int) from public, anon, authenticated;

-- periodic cleanup of stale windows
create or replace function public.cleanup_rate_limits() returns void
language sql security definer set search_path = public as $$
  delete from public.rate_limits where window_start < now() - interval '2 days';
$$;

-- ------------------------------------------------------ 3. terms versioning --
create table if not exists public.legal_documents (
  id         text primary key,            -- 'terms' | 'risk_disclosure'
  version    text not null,
  title      text not null,
  body_md    text not null,
  updated_at timestamptz not null default now()
);
alter table public.legal_documents enable row level security;
drop policy if exists legal_read on public.legal_documents;
create policy legal_read on public.legal_documents for select to authenticated using (true);

insert into public.legal_documents (id, version, title, body_md) values
 ('terms', '2026-07-v1', 'Live Trading Terms of Use',
  E'**PLACEHOLDER — replace with attorney-reviewed terms before public launch.**\n\nBy enabling live execution you acknowledge: (1) Free Agent Mission Control is a trade decision-support tool, not a broker-dealer or investment adviser; (2) every live order is initiated by your explicit approval; (3) you are solely responsible for orders sent to your brokerage account; (4) software, connectivity, or broker failures can cause losses including missed stops; (5) you will not hold Free Agent Trader liable for trading losses.'),
 ('risk_disclosure', '2026-07-v1', 'Risk Disclosure Statement',
  E'**PLACEHOLDER — replace with attorney-reviewed disclosure before public launch.**\n\nTrading futures, options, stocks, crypto, and forex involves substantial risk of loss and is not suitable for every investor. Leverage can work against you: you may lose more than your initial investment. Past performance, signal scores, and Luna commentary are informational and do not guarantee future results. Only trade with capital you can afford to lose.')
on conflict (id) do nothing;

-- ------------------------------------------------------- 4. scheduled jobs ---
-- pg_cron fires the scheduled-tasks edge function every minute via pg_net.
-- SETUP (one time, per README): insert your project values into internal_config.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.internal_config (
  key   text primary key,
  value text not null
);
alter table public.internal_config enable row level security;  -- no policies: service role only

create or replace function public.invoke_scheduled_tasks() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_url text;
  v_key text;
begin
  select value into v_url from public.internal_config where key = 'functions_base_url';
  select value into v_key from public.internal_config where key = 'service_role_key';
  if v_url is null or v_key is null then return; end if;   -- not configured yet
  perform net.http_post(
    url     := v_url || '/scheduled-tasks',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
    body    := '{}'::jsonb
  );
end; $$;

-- every minute: pipeline maintenance; daily: cache/limit cleanup
select cron.schedule('famc-scheduled-tasks', '* * * * *', 'select public.invoke_scheduled_tasks()');
select cron.schedule('famc-cleanup', '15 3 * * *',
  'select public.cleanup_rate_limits(); delete from public.provider_cache where expires_at < now();');
