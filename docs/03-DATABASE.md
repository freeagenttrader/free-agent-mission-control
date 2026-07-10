# Free Agent Mission Control — Database Schema

Full DDL with all columns, types, indexes, triggers, and RLS policies lives in
**`supabase/migrations/0001_init.sql`** — that file is the source of truth.
This doc is the map.

## Table map

| Table | Purpose | Key relationships | RLS |
|---|---|---|---|
| `plans` | Plan definitions + limits (AI calls/day, provider calls/day, live allowed, shared keys) | ← profiles.plan_id | read: all authed |
| `profiles` | User identity, role, status, plan, live flag, enabled asset classes, terms acceptance | 1:1 auth.users | own read/update (privileged columns locked); admin full |
| `invite_codes` | Invite/approval gating | plans | admin only |
| `tradingview_webhooks` | Per-user webhook secret + rate limit (auto-created on signup) | profiles | own read |
| `webhook_logs` | Every inbound request incl. rejected/duplicate | webhooks, profiles | own read |
| `strategies` | User strategies + global templates (`user_id null, is_template`) | profiles | own CRUD; templates readable |
| `user_strategy_settings` | Per-strategy mode override, limits, live toggle | strategies | own CRUD |
| `risk_rules` | 1:1 user risk configuration (all §7 toggles) | profiles | own CRUD |
| `signals` | The mission record: raw + normalized payload, status machine, dedupe hash (unique per user) | webhook_logs, strategies | own read; writes server-only |
| `signal_context_snapshots` | Cached enrichment (quote/trend/news/econ/insider/earnings/liquidity), `degraded` flag | signals | own read |
| `rule_checks` | Every individual rule result (name, status, points, detail) — explainability | signals | own read |
| `trade_scores` | Deterministic score + grade + breakdown + block reasons (1:1 signal) | signals | own read |
| `luna_summaries` | AI briefings/debriefs + provider + token/cost columns | signals | own read |
| `trade_decisions` | approve_live / paper / reject / delay + params (immutable) | signals | own read; insert via edge fn |
| `broker_connections` | Adapter id, paper/live, status, default asset classes, NT8 bridge token | profiles | own read/delete; write server-only |
| `broker_accounts` | Synced account list, balances | broker_connections | own read |
| `broker_tokens_encrypted` | AES-256-GCM ciphertext only | broker_connections | **no user policies — service role only** |
| `provider_keys_encrypted` | BYO provider/AI keys, encrypted | profiles | **no user policies — service role only** |
| `paper_trades` | Simulated fills, slippage, manual close, P/L | signals | own read + close |
| `live_orders` | Broker orders; partial unique index = one active order per signal | signals, broker_connections | own read; write server-only |
| `order_events` | Append-only order lifecycle stream | live_orders | own read |
| `bridge_orders` | NT8 bridge delivery queue (queued→delivered→acked) | live_orders | own read |
| `economic_events` / `news_items` / `insider_activity` | Shared intel storage (dedup unique keys) | — | read: all authed; write server-only |
| `provider_cache` | TTL response cache keyed `domain:provider:method:hash` | — | service role only |
| `provider_usage_logs` | Per-call usage (cached?, ok?, latency) | profiles | admin |
| `ai_usage_logs` | Tokens + cost per user | profiles | own + admin |
| `rate_limits` | Sliding-window counters `(scope,key,window)` | — | service role only |
| `notifications` | Transport-agnostic notification source of truth | signals | own read/mark-read |
| `push_subscriptions` | Web Push endpoints (VAPID) | profiles | own CRUD |
| `kill_switches` | user / broker / strategy / global scopes | profiles, strategies | own manage (non-global); admin all |
| `audit_logs` | Append-only, every state transition (no update/delete policies) | any entity | own + admin read |
| `admin_actions` | Every admin call, immutable | profiles | admin read |

## Design decisions worth knowing

1. **Signal status machine** (`signal_status` enum) drives the whole UI: `received → normalized → enriched → scored → awaiting_approval → approved | rejected | delayed | blocked | expired → paper_routed | live_routed | failed`.
2. **Dedupe** is a unique index on `(user_id, dedupe_hash)` where the hash = sha256 of `symbol|side|strategy|entry-bucket|5-minute-window`. Duplicate inserts fail atomically — no race conditions.
3. **Privileged profile columns** (`role`, `status`, `plan_id`, `live_trading_enabled`) are frozen in the user's own UPDATE policy; only the service role (admin-actions edge function) can change them.
4. **Secrets never have read policies.** Users see key *existence* via masked metadata returned by edge functions, never ciphertext or plaintext.
5. **Append-only audit**: `audit_logs` and `order_events` have no UPDATE/DELETE policies for any authenticated role.
6. **Realtime** publication on `signals`, `notifications`, `live_orders` gives the dashboard live updates with zero polling.
7. **Signup trigger** auto-provisions profile (status `pending`), webhook secret, and default risk rules — one INSERT, fully consistent onboarding state.
