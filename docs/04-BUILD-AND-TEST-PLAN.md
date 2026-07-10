# Free Agent Mission Control — Build Plan & Testing Plan

The full application is designed day one (schema, adapters, interfaces all exist);
phases only control which implementations are live.

## Phase 1 — Command Center Core (this codebase)

- Auth (email/password + magic link), signup trigger, admin approval gate, invite codes
- TradingView webhook receiver: secret validation, schema validation, dedupe, rate limit, logging
- Multi-asset parser: all five engines (futures/stocks/options/crypto/forex)
- Deterministic rule/scoring engine with full per-check persistence
- Signal dashboard + signal cards + signal detail (Realtime-updating)
- Paper trading adapter (full) + Mock broker (full)
- Broker adapter framework + **Alpaca adapter (paper endpoint)** + **NT8 bridge (add-on + queue)**
- All provider interfaces + Mock providers + **Finnhub** (quote/trend/news/econ) + **SEC EDGAR** (insider)
- Luna adapter framework + MockAIProvider + deterministic non-AI fallback + OpenAI/Claude/Gemini adapters (env-gated)
- In-app notifications + Web Push scaffold
- Admin dashboard: user approval, plan assignment, live toggle, usage view, kill switch
- Landing page + onboarding + full mission-control UI

**Exit criteria:** a real TradingView alert flows to a scored, Luna-briefed signal card and a paper fill in under 5 seconds; RLS test suite green; zero secrets client-side.

## Phase 2 — Live Fire

- Alpaca live endpoint enablement (per-user gate + terms + second confirmation)
- Web Push in production (VAPID keys), email notifications (Resend)
- Provider usage/cost dashboards wired to real billing math
- Order-status polling job (pg_cron) for fills/partials
- Stripe subscriptions mapped to `plans`
- Onboarding polish, waitlist automation

## Phase 3 — Fleet Expansion

- TradeStation adapter (OAuth), Tradovate adapter, IBKR Client Portal adapter, crypto exchange adapter
- Options engine depth: real chain data, contract suggestion UI, spread strategies interface
- Expo mobile app (reuse domain types + Supabase client), FCM/Expo push transport
- Advanced Luna: daily debriefs, weekly performance reads, strategy coaching
- Coach/student roles, team accounts, affiliate program

---

# Testing Plan (Deliverable H)

| # | Test | Method | Pass criteria |
|---|---|---|---|
| 1 | Webhook happy path | POST each of the 5 asset-class template payloads to `/tradingview-webhook/{secret}` | 200, `webhook_logs.status=accepted`, signal created, status advances to `awaiting_approval` |
| 2 | Webhook bad secret | POST with wrong secret | 401, `rejected_secret` log, no signal row, constant-time compare (no timing oracle) |
| 3 | Malformed payload | Missing `symbol`/`side`, oversized body, non-JSON | 400 with field-level error, `rejected_schema` log |
| 4 | Duplicate alert | Same payload twice within window | Second → 200 `{status:"duplicate"}`, no second signal (unique index holds under concurrency: fire 10 in parallel) |
| 5 | Rate limit | 100 posts/min to one secret | 429 after configured limit, `rate_limited` logs |
| 6 | Rule engine unit tests | Run `deno test` over scoring fixtures | Every scoring rule produces documented points; grade boundaries (85/70/55/40) exact; kill-switch/duplicate/live-disabled force ≤ 0 and `blocked=true` |
| 7 | Engine validation | Feed invalid alerts per engine (futures w/o stop, options w/o direction, forex bad pair) | Engine returns typed errors, signal marked `failed` with reason |
| 8 | Paper trade | Approve signal as paper | `paper_trades` row with entry±slippage, notification emitted, dashboard updates via Realtime |
| 9 | Broker adapter contract | Run adapter contract test against Mock + Paper + Alpaca(paper) | All `BrokerAdapter` methods satisfy shared contract suite |
| 10 | Live safety gauntlet | Attempt live order as: unapproved user / live disabled / asset class off / kill switch on / risk violated / duplicate | Every attempt rejected server-side with audit log; UI state irrelevant |
| 11 | Permission tests | Trader calls admin-actions; user A reads user B's signals via PostgREST | 403 / zero rows (RLS) |
| 12 | RLS suite | SQL tests as `authenticated` role for every table incl. secret tables | Secret tables return zero rows always; own-row isolation everywhere |
| 13 | Luna summary | Mock provider + real provider (if key) | Valid JSON schema out; token usage logged; fallback summary when AI disabled/quota hit |
| 14 | NT8 bridge | Queue order → run add-on against dev project → ack | `bridge_orders` queued→delivered→acked; order_events shows bridge_ack |
| 15 | Kill switch | Activate each scope mid-flow | In-flight approvals blocked, notification sent, audit logged |
| 16 | Secret hygiene | Grep built frontend bundle for key patterns; inspect network traffic | No service key, no provider keys, no ciphertext client-side |

Automation: engine/scoring/validators are dependency-free TS → `deno test supabase/functions/_shared/` in CI. Webhook/RLS tests run against a Supabase preview branch.
