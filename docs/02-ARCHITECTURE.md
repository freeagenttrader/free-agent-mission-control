# Free Agent Mission Control — Technical Architecture

## 0. Stack Assessment (requested before coding)

Your preferred stack (Next.js + Supabase + Vercel) **is the right choice** for this product. Reasons and adjustments:

**Keep:**
- **Next.js 14 (App Router) on Vercel** — SSR landing page for marketing SEO, client dashboard, API co-location, free tier friendly. React components can later be lifted into React Native/Expo (shared `lib/` domain types, no DOM assumptions in business logic).
- **Supabase** — Auth, Postgres with RLS, Edge Functions (Deno), Realtime (dashboard live-updates on new signals — big UX win, no polling), Storage. One vendor, generous free tier, scales to paid without re-architecture.
- **Supabase Edge Functions for the webhook + pipeline** — TradingView webhooks must hit a stable, always-on endpoint with low cold-start; Edge Functions are ideal and keep broker/provider secrets off Vercel entirely.

**Adjustments I recommend (and built in):**
1. **All trading logic lives in Supabase Edge Functions, not Next.js API routes.** Next.js is presentation only. One security boundary, one place secrets live.
2. **Shared domain code in `supabase/functions/_shared/`** (engines, scoring, adapters) written in dependency-free TypeScript — runs in Deno today, portable to Node/RN later. Frontend imports the *types* only.
3. **`pg_cron` + a `jobs` pattern** instead of an external queue for Phase 1 (delayed signals, cache expiry, order-status polling). Swap to a real queue (Upstash QStash) only if volume demands it — cost control.
4. **Web Push via VAPID (self-hosted, free)** rather than a paid notification SaaS; the `notifications` table is transport-agnostic so Expo/FCM slots in later.
5. **Encryption:** AES-256-GCM in Edge Functions using a `CREDENTIALS_ENCRYPTION_KEY` env secret (WebCrypto, no extension dependency); optionally move to Supabase Vault later. Ciphertext-only tables with **no user-readable RLS policy** (service role only).
6. **Realtime channel per user** for signal updates — the dashboard feels alive without hammering the DB.

## 1. System Diagram (text)

```
┌────────────┐  alert JSON   ┌──────────────────────────────────────────────┐
│ TradingView │ ────────────▶ │ Supabase Edge Fn: tradingview-webhook/{secret}│
└────────────┘               │  validate secret → validate payload → dedupe │
                             │  → webhook_logs → signals (status=received)  │
                             └───────────────┬──────────────────────────────┘
                                             │ invoke (async)
                             ┌───────────────▼──────────────────────────────┐
                             │ Edge Fn: process-signal                       │
                             │ 1 identify user/strategy/asset class          │
                             │ 2 assetEngine.normalize + validate            │
                             │ 3 enrichment: provider adapters (cached)      │
                             │    marketData | news | econCalendar | insider │
                             │ 4 rule engine → rule_checks + trade_scores    │
                             │ 5 mode gate (signal/balanced/strict/luna/cust)│
                             │ 6 Luna adapter → luna_summaries (or fallback) │
                             │ 7 notifications (in-app + web push + email)   │
                             └───────────────┬──────────────────────────────┘
                                             │ Realtime + Push
┌─────────────────────────┐   decision       ▼
│ Next.js on Vercel        │ ◀──────── User dashboard (signal card)
│  Landing / Auth / App    │ ────────▶ Edge Fn: trade-decision
│  (anon key only, RLS)    │           approve|reject|delay|paper|live
└─────────────────────────┘           │
                             ┌────────▼─────────────────────────────────────┐
                             │ Edge Fn: execute-trade (live) / paper fill    │
                             │ revalidate: permission, live flag, asset      │
                             │ class, broker support, risk, dupes, kill sw.  │
                             │ → BrokerAdapter.preview → placeOrder          │
                             │ → live_orders + order_events + audit_logs    │
                             └────────┬─────────────────────────────────────┘
                    ┌────────────────┼───────────────────┐
              ┌─────▼─────┐   ┌──────▼──────┐   ┌────────▼────────┐
              │ Alpaca API │   │ NT8 Bridge   │   │ Paper Simulator │
              │ (paper/live)│  │ (add-on polls│   │ (internal)      │
              └───────────┘   │  nt8-bridge  │   └─────────────────┘
                              │  edge fn)    │
                              └─────────────┘
Providers (backend-only, cached): Finnhub · SEC EDGAR · FMP/Polygon/… stubs
AI (backend-only): OpenAI | Claude | Gemini | Mock — via AIProvider adapter
Admin: Next.js /admin (role-gated) → Edge Fn: admin-actions (service ops)
```

## 2. Repository Structure

```
free-agent-mission-control/
├── docs/                          # PRD, architecture, schema, plans, marketing
├── supabase/
│   ├── migrations/
│   │   └── 0001_init.sql          # full schema + indexes + RLS + seed plans
│   ├── functions/
│   │   ├── _shared/               # domain core (Deno-compatible, no deps)
│   │   │   ├── types.ts           # all domain types (single source of truth)
│   │   │   ├── db.ts              # service-role client helper
│   │   │   ├── crypto.ts          # AES-GCM encrypt/decrypt, constant-time cmp
│   │   │   ├── validate.ts        # payload validation (hand-rolled, zod-like)
│   │   │   ├── engines/           # base + futures/stocks/options/crypto/forex
│   │   │   ├── scoring/ruleEngine.ts
│   │   │   ├── providers/         # ai/ marketData/ news/ econ/ insider/
│   │   │   ├── brokers/           # BrokerAdapter + paper/alpaca/nt8/stubs
│   │   │   └── notify.ts          # notification fan-out (in-app, webpush, email)
│   │   ├── tradingview-webhook/index.ts
│   │   ├── process-signal/index.ts
│   │   ├── trade-decision/index.ts     # approve/reject/delay/paper/live
│   │   ├── nt8-bridge/index.ts         # NT8 add-on poll + ack endpoint
│   │   └── admin-actions/index.ts
│   └── config.toml
├── ninjatrader/
│   └── FreeAgentBridge.cs         # NT8 add-on: polls approved futures orders
├── src/                           # Next.js 14 App Router
│   ├── app/
│   │   ├── page.tsx               # landing (marketing)
│   │   ├── (auth)/login|signup|pending/
│   │   ├── (app)/dashboard|signals/[id]|brokers|strategies|settings|
│   │   │        performance|onboarding|tradingview/
│   │   └── admin/
│   ├── components/                # SignalCard, ScoreBadge, LunaBriefing, …
│   └── lib/                       # supabase clients, shared UI types, utils
├── .env.example
├── package.json / tailwind.config.ts / next.config.mjs / tsconfig.json
└── README.md                      # setup + deployment
```

## 3. Backend Structure — Edge Function / API Plan (Deliverable D)

| Function | Method/Route | Auth | Purpose |
|---|---|---|---|
| `tradingview-webhook` | `POST /tradingview-webhook/{webhookSecret}` | webhook secret (constant-time) | Receive, validate, dedupe, persist alert; enqueue processing. Returns `{status, signal_id}`. |
| `process-signal` | invoked internally / `POST` (service) | service role | Normalize → enrich → score → mode gate → Luna → notify. Idempotent per signal. |
| `trade-decision` | `POST /trade-decision` | user JWT | Body `{signal_id, decision, params?}`. Decisions: `approve_live`, `paper`, `reject`, `delay`. Writes `trade_decisions`, triggers execution paths. |
| `execute` (inside trade-decision) | — | server-side | Live: full revalidation gauntlet → adapter preview → place → `live_orders` + `order_events`. Paper: simulated fill → `paper_trades`. |
| `nt8-bridge` | `GET /nt8-bridge/poll` · `POST /nt8-bridge/ack` | per-connection bridge token | NT8 add-on polls approved futures orders routed to `ninjatrader` broker; acks fills/rejects back. |
| `admin-actions` | `POST /admin-actions` | user JWT + admin role check | approve_user, disable_user, set_plan, toggle_live, toggle_asset_class, kill_switch, provider settings. Every call → `admin_actions`. |
| Auth/profile | Supabase Auth + direct table access under RLS | user JWT | signup, login, magic link, password reset; `profiles` row auto-created by trigger, `status=pending` until approved/invite code. |
| Notifications | `notifications` table + Realtime; web push sent by `notify.ts` | RLS | Read/mark-read direct from client; push subscription stored in `push_subscriptions`. |
| Broker connect | `POST /admin-actions`? No — `POST /trade-decision`? No — dedicated flow in `brokers-connect` logic inside `trade-decision`? | — | Broker credential submission goes to `POST /broker-connect` (part of `admin-actions` file in P1 as `user-actions` handler; separate `broker-connect` function in code) — encrypts keys server-side, tests connection, stores status. |

*(In the codebase, broker connect/test lives in `trade-decision` sibling function `broker-connect` for clean separation.)*

**Processing contract:** every stage writes its artifact (`webhook_logs` → `signals` → `normalized payload on signals` → `signal_context_snapshots` → `rule_checks` → `trade_scores` → `luna_summaries` → `notifications`), so any stage can be replayed and the Signal Detail page can show the full pipeline.

## 4. Provider Adapter Structure

Every domain has one interface + factory that selects implementation from (a) user's own encrypted key, (b) Free Agent plan key (env), (c) mock. All calls go through a **cache layer** (`provider_cache` table, TTL per data type) and a **usage logger** (`provider_usage_logs`).

```ts
interface MarketDataProvider { getQuote(sym); getTrend(sym, tf); getEarnings(sym); getOptionsChain?(sym) }
interface NewsProvider       { getHeadlines(sym, lookbackH); getBreaking(sym) }
interface EconomicCalendarProvider { getEvents(fromISO, toISO, impact?) }
interface InsiderActivityProvider  { getRecentActivity(sym, lookbackDays) }
interface AIProvider         { generateJson(system, user, schemaHint): {json, usage} }
```

Fallback chain: primary provider → secondary → mock (flagged `degraded: true` in the context snapshot so scoring can treat missing data as "unknown", never as "pass").

## 5. Broker Adapter Structure

```ts
interface BrokerAdapter {
  id: BrokerId; displayName: string;
  supportsAssetClass(ac: AssetClass): boolean;
  supportsLive(): boolean;
  connect(creds) / disconnect() / refreshAuth();
  getAccounts(); getBalances(acct); getPositions(acct); getOpenOrders(acct);
  mapSymbol(normalizedSymbol, ac): string;
  validateOrder(o): ValidationResult;
  previewOrder(o): OrderPreview;          // est. cost, margin, buying power
  placeOrder(o): PlacedOrder;             // returns broker order id + status
  cancelOrder(id); getOrderStatus(id);
}
```

Implementations: `PaperTradingAdapter` (full, internal fills at signal entry ± configurable slippage), `MockBrokerAdapter` (full, deterministic for tests), `AlpacaAdapter` (working — paper base URL P1, live P2; stocks + crypto), `NinjaTraderBridgeAdapter` (working — writes to `bridge_orders` queue consumed by the NT8 add-on), `TradeStationAdapter` / `TradovateAdapter` / `InteractiveBrokersAdapter` / `CryptoExchangeAdapter` / `RobinhoodAdapter` (typed stubs that throw `NotImplementedError` with clear messages and documented API notes).

**Live-order gauntlet (always, server-side):** user approved && account active && terms acknowledged && `live_trading_enabled` && asset class enabled for user && broker connection active && adapter `supportsAssetClass` && no kill switch (user/broker/strategy/global) && risk rules re-pass && no duplicate open order for signal && order validates && (second confirmation satisfied if required) → pre-trade audit log → place → post-trade audit log.

## 6. Notification Structure

`notifications` table is the source of truth (type, severity, title, body, signal_id, read_at). Fan-out in `notify.ts`: (1) insert row → Realtime pushes to open dashboards; (2) Web Push via VAPID to all `push_subscriptions` for the user; (3) optional email (Resend/SMTP adapter, env-configured, off by default). Notification types: signal_received, signal_blocked, approval_required, trade_approved, trade_sent, trade_filled, trade_rejected, risk_rule_triggered, broker_disconnected, api_key_expired, daily_loss_warning, economic_event_warning. Mobile later: add an `expo_push_tokens` transport — zero schema change.

## 7. UI/UX Blueprint (Deliverable E)

**Design language:** dark mission-control. Background `#07090D`, panels `#0D1117`, borders `#1C2530`, primary accent `#22D3A0` (mission green), warning amber `#F5A623`, danger `#F4506A`, Luna violet `#8B7CF6`, text `#E6EDF3`. Fonts: `Rajdhani`/`Inter` for UI, `JetBrains Mono` for numbers. Cards with 1px borders + subtle glow on state; no gradients-everywhere, no childish neon.

**Pages:** Landing · Login · Signup (invite code) · Pending approval · Onboarding (8 steps) · Dashboard (mission board) · Signal detail · TradingView setup · Broker connections · Strategy settings · Risk settings · Performance · Notifications · Account · Admin (users, approvals, usage/cost, audit logs, kill switch).

**Key components:** `SignalCard` (asset badge, symbol, side, strategy chip, entry/stop/target grid, ScoreBadge A–F, warnings row, Luna one-liner, Approve/Reject/Paper/Delay buttons), `ScoreBadge`, `LunaBriefing` panel, `RuleCheckList` (pass/warn/block rows), `RiskStatusBar` (daily loss, trades used, cooldown), `BrokerCard`, `KillSwitchButton`, `ModeSelector`, `MarketIntelPanel` (news/econ/insider tabs), `OrderPreviewModal` (live confirmation), `EmptyState` mission-themed.

**Flows:**
- *Signal approval:* push → open card → (optional) expand Luna briefing + checks → Approve → if live: OrderPreviewModal with broker preview + "CONFIRM LIVE EXECUTION" hold-to-confirm → status chip transitions Pending→Sent→Filled via Realtime.
- *Broker connect:* Add broker → pick adapter → credential form (keys posted straight to edge function, never stored client-side) → Test connection → choose paper/live + default account per asset class → status card.
- *Onboarding:* linear stepper, progress persisted per step, skippable to dashboard after step 4 (TradingView), with checklist widget until complete.
- *Admin:* pending-users queue with one-click approve+plan assign; user drawer with toggles (live, asset classes, brokers); usage tab with provider/AI cost per user; global kill switch behind type-to-confirm.

**Mobile responsiveness:** mobile-first cards, bottom action bar for approve/reject on small screens, single-column dashboard < 768px, large touch targets (min 44px), sticky risk status bar. Business logic isolated from DOM so screens port to Expo later.

## 8. Security Architecture

- **RLS everywhere**: users see only their rows; admin policies check `profiles.role = 'admin'` via `is_admin()` security-definer function; secret tables (`broker_tokens_encrypted`, `provider_keys_encrypted`) have **no** select policy for authenticated users — service role only, with masked metadata exposed through views.
- **Secrets**: AES-256-GCM (WebCrypto) with `CREDENTIALS_ENCRYPTION_KEY`; random IV per record; key never in DB. Frontend only ever holds the Supabase anon key.
- **Webhook**: 32-byte URL-safe secret per user, constant-time comparison, per-secret rate limit (default 60/min), payload size cap (8 KB), strict schema validation, dedupe hash (user+symbol+side+strategy+bar-window) with unique index.
- **Execution**: backend-only; the full gauntlet in §5 runs on every live order regardless of what the client sends.
- **Audit**: `audit_logs` (append-only, no update/delete policies) for every state transition; `admin_actions` for every admin call.
- **Rate limiting**: `rate_limits` sliding-window table keyed `(scope, key, window)` used by webhook, AI calls, provider calls, decision endpoint.
- **Errors**: structured logs with secret-redaction helper; user-facing errors are generic.
- **Legal**: risk disclosure + terms acknowledgment stored with timestamp + version before live enablement.

## 9. Cost-Efficiency Architecture

Mock providers default in dev · BYO keys honored before Free Agent keys · `provider_cache` TTLs (quote 30s, trend 5m, news 10m, econ calendar 6h, earnings 24h, insider 24h) · context-snapshot reuse for signals on same symbol within 5m · AI called only when mode requires it and plan quota remains; deterministic fallback summary otherwise · per-user usage + token logs → admin cost dashboard · plan-based caps enforced server-side · signal-only mode performs zero provider calls · batchable econ-calendar fetch shared across all users daily.

## 10. Deployment Structure

- **Vercel**: Next.js app; env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`.
- **Supabase**: `supabase db push` (migrations) → `supabase functions deploy` (five functions) → `supabase secrets set` (service key, encryption key, provider keys, AI keys, VAPID pair, email key).
- **TradingView** → points at `https://<project>.supabase.co/functions/v1/tradingview-webhook/{secret}`.
- Environments: `dev` (mock providers, mock broker), `staging` (real providers, Alpaca paper), `prod` (live enabled per user). CI later: GitHub Actions running typecheck + engine/scoring unit tests + a webhook integration test against a preview branch.
