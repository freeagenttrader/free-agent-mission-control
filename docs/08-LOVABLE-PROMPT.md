# Lovable Build Prompt — Free Agent Mission Control

Paste the block below into Lovable as your first message. Connect Supabase (Lovable's
native integration) when prompted. Build in the phases listed at the end so each part is
testable. Note: Lovable uses React + Vite + Tailwind + shadcn/ui + Supabase — this prompt
is written for that stack (our reference build used Next.js, but the product is identical).

---

Build a production-style SaaS web app called **Free Agent Mission Control** for the brand
**Free Agent Trader**. Tagline: "Signals. Market intelligence. Broker execution. You stay in
control." It is a premium trade-decision command center that turns TradingView webhook alerts
into scored, risk-checked, AI-explained trade decisions the user approves manually. It is NOT
an auto-trading bot and NOT financial advice — the human approves every trade.

Use React + Vite + TypeScript + Tailwind + shadcn/ui, and connect Supabase for auth, database,
row-level security, and edge functions. Keep all trading logic and secrets in Supabase edge
functions — the browser only ever holds the Supabase anon key.

## DESIGN SYSTEM
Premium dark trading SaaS with a subtle "mission control" feel — modern and trustworthy, NOT a
military terminal. Avoid words like classified, clearance, recruit, eyes-only.
- Colors: background #04090F, panels #071322, elevated #0B1D33, borders #14324D, primary cyan
  #2DD4F0, positive/approve green #2EE6A8, warning amber #FFB640, danger #FF5470, AI-accent
  violet #9D8CFF, text #EAF6FF, muted #7E97AD.
- Fonts: Inter for body (readable, 15px), Chakra Petch for headings only, JetBrains Mono for
  numbers/prices. Rounded-xl cards, 1px borders, restrained cyan glow on active elements.
- Every page needs a helpful empty state with clear next-step buttons. Fully mobile-responsive
  with a bottom nav bar on phones (Dashboard, TradingView, Brokers, Alerts, Profile) and
  thumb-friendly stacked Approve/Paper/Reject buttons on signal cards.

## AUTH & ROLES
Supabase email/password + magic link + forgot/reset password. On signup create a `profiles`
row with status `pending`; a new user sees a "waiting for approval" screen until an admin
approves them. Optional invite codes that auto-approve and assign a plan. Roles: admin, trader
(plus reserved coach/student/beta/affiliate). Admins approve users and control live-trading
access. Plans: Starter (free), Pro, Power Trader, Command.

## DATABASE (Supabase, RLS on every table; users see only their own rows; admin sees all;
secret tables have NO user read policy — service role only)
profiles (role, status, plan_id, live_trading_enabled, enabled_asset_classes[], default_mode,
timezone, experience_level, preferred_market, paper_balance, terms_accepted_at,
risk_disclosure_accepted_at, terms_version, onboarding_step, notification_settings jsonb,
trading_preferences jsonb) · plans · invite_codes · tradingview_webhooks (per-user secret) ·
webhook_logs · strategies · risk_rules (max trades/day, max daily loss, max risk/trade, max
position size, cooldowns, news-window filters, options liquidity, trend/volume requirements,
approval_only, require_second_confirmation) · signals (raw_payload, normalized, status machine:
received→normalized→enriched→scored→awaiting_approval→approved/rejected/delayed/blocked/expired
→paper_routed/live_routed/failed, dedupe_hash unique per user) · signal_context_snapshots ·
rule_checks · trade_scores (score 0-100, grade A-F, blocked, block_reasons[], breakdown jsonb) ·
luna_summaries · signal_notes · trade_decisions · broker_connections · broker_accounts ·
broker_tokens_encrypted (AES-256, service-role only) · provider_keys_encrypted (service-role
only) · paper_trades · live_orders · order_events · bridge_orders (NinjaTrader queue) ·
economic_events · news_items · insider_activity · provider_cache · provider_usage_logs ·
ai_usage_logs · notifications · push_subscriptions · kill_switches (scope: user/broker/strategy/
asset_class/global) · legal_documents (versioned) · audit_logs (append-only) · admin_actions.

## CORE PIPELINE (Supabase edge functions)
1. `tradingview-webhook/{secret}` — receives POST alerts from TradingView. Validate the
   per-user secret (constant-time), validate JSON payload, rate-limit, block duplicates
   (unique dedupe hash), log every call, detect asset class, create a signal, trigger
   processing. Return clear status.
2. `process-signal` — normalize via an asset engine → enrich with market context (cached) →
   run the deterministic rule/scoring engine → generate Luna's AI summary (or a rule-based
   fallback) → send notifications. Save every artifact so the pipeline is fully explainable.
3. `trade-decision` — user JWT. Handles approve_live / paper / reject / delay, plus broker
   connect/test, provider-key save/delete/list, rotate webhook, and test notification. Live
   orders pass a full server-side safety gauntlet (see below).
4. `admin-actions` — admin only; approve/disable users, set plan/role, toggle live trading,
   set asset classes, force approval-only, reset terms, create invites, kill switches
   (incl. asset-class + global), reset demo data. Everything is audit-logged.
5. `scheduled-tasks` (cron each minute) — re-fire delayed signals, expire stale signals,
   auto-close paper trades at stop/target, poll live order status.

## FIVE ASSET ENGINES (each validates required fields, normalizes symbols, computes position
risk/reward, adds asset-specific warnings): futures (tick size/value, contract specs, sessions,
prop-firm drawdown), stocks (earnings, volume, insider, gap, shortability), options (delta/IV/
spread/OI filters, alert-only + contract-suggestion modes, extra caution), crypto (24/7,
percent-of-account sizing, volatility, stablecoin pairs), forex (pip value, lot sizing, spread,
sessions, leverage).

## DETERMINISTIC SCORING (rules produce the score; AI only explains it)
Start 70. +10 trend confirms, +5 volume confirms, +5 no nearby news, +5 clean liquidity, +5
strong recent strategy performance. −20 high-impact news in the user's window, −15 earnings
today/tomorrow, −10 recent insider selling, −10 weak sector alignment, −15 low liquidity, −25
near daily loss limit. Hard blocks (−100): duplicate alert, kill switch active, live trading
disabled, risk-rule violation. Grades: 85+ A/Strong, 70-84 B/Valid, 55-69 C/Caution, 40-54
D/Risky, <40 Blocked. Save every individual rule check.

## SIGNAL MODES
Signal Only (push everything, no extra data calls), Balanced (dedupe + basic risk + news
warnings), Strict (multi-confirmation, blocks news/liquidity/earnings/risk violations), Luna
Review (full AI briefing before decision), Custom (user toggles).

## LUNA (AI analyst) — flagship feature, advisory only, NEVER places trades
Provider adapter system: Mock (rule-based fallback, free/default), OpenAI, Claude, Gemini,
plus bring-your-own-key. Luna gets only sanitized structured context (never broker secrets).
Outputs: per-signal plain-English brief (summary, risk warnings, why it passed/blocked,
suggested caution level), a dashboard Market Brief (market mode Quiet/Steady/Active/News-heavy,
news risk, next event, today's summary), and a Performance-page daily debrief.

## BROKER FRAMEWORK (one adapter interface: connect, getAccounts, getBalances, getPositions,
validateOrder, previewOrder, placeOrder, cancelOrder, getOrderStatus, mapSymbol,
supportsAssetClass). Working: Paper Trading (built-in simulator, always available, realistic
slippage) and Alpaca (stocks+crypto, paper+live). NinjaTrader 8 bridge for futures (generate a
bridge token; a local NT8 add-on polls approved orders and reports fills back — Mission Control
never sees NT8 credentials). Typed stubs with real setup wizards for TradeStation (OAuth),
Tradovate, Interactive Brokers, and a generic crypto-exchange adapter. Robinhood shows
"pending official API support" only — never build on unofficial APIs. Each broker gets a
step-by-step setup wizard (modal) showing supported markets, required credentials, paper/live
support, setup difficulty, safety notes, test connection, and disconnect. Encrypt all broker
credentials server-side (AES-256); never show them in the browser again.

## LIVE-ORDER SAFETY GAUNTLET (re-checked server-side on EVERY live order, never trusting the
client): account approved, terms + risk disclosure acknowledged, plan allows live, profile
live flag on, asset class enabled, broker supports the asset class, no kill switch (user/
broker/strategy/asset-class/global), fresh score not blocked, risk rules re-pass, no duplicate
open order, second confirmation if required. One active live order per signal (unique index).

## DATA PROVIDERS (cost-efficient adapter system): Mock (free default), plus stubs/adapters for
Finnhub (quotes/trend/news/economic), SEC EDGAR (insider/Form 4), FMP, Polygon. Cache all
responses with TTLs, reuse context snapshots for nearby signals, rate-limit per user/plan,
track usage per user, and never call paid providers in Signal-Only mode or AI unless needed.

## NOTIFICATIONS: in-app notification center (bell + unread count, mark read/all read, clear),
browser web push (VAPID, opt-in toggle, respects quiet hours + urgent-only), and email via
Resend if RESEND_API_KEY is set (otherwise mock/log mode). Per-event toggles: new signal,
blocked signal, trade updates, broker failures, high-impact news, daily summary.

## PAGES
- **Public landing (/)** — hero ("Turn TradingView alerts into controlled trade decisions"),
  How It Works (5 steps), 8 feature cards, supported markets, trust/safety grid, pricing tiers,
  and an FAQ including "Is this financial advice?" (no) and "Does it place trades
  automatically?" (no). Compliance footer.
- **Auth** — login, signup (+invite code), pending-approval, forgot/reset password.
- **10-step onboarding wizard** (saves progress to Supabase, back/continue/skip): welcome →
  choose markets → trading mode → alert strictness → connect TradingView (webhook URL, copy,
  test-alert, status) → connect broker or skip → risk preset (Conservative/Balanced/Aggressive/
  Custom) → notifications → send demo signal → finish to dashboard.
- **Dashboard** — command header with plan/status chips and quick actions (Launch Demo Mode,
  Send Demo Signal, Connect TradingView, Connect Broker, Risk Rules, Kill Switch); a Setup
  Launchpad showing 10 completion steps computed from real data; metric tiles (today's signals,
  pending, live/paper, paper P/L); Luna Market Brief; Risk Check progress bars; Brokers & Events
  panel; and the signal approval queue with filters. Strong empty state.
- **Signal card** — asset class, symbol, direction, strategy, time, entry/stop/target, size,
  risk $, reward $, R:R, A-F score, mode, status, collapsible rule checks, warnings, Luna
  summary, and Approve/Paper/Reject/Delay/Details buttons. If live is unavailable, show exactly
  why on the card ("Live unavailable: no broker connected", "…approval-only mode is on",
  "…admin approval required", "…terms not acknowledged").
- **Signal detail (/signals/:id)** — full summary, raw TradingView payload, market context
  snapshot, rule score breakdown, Luna full briefing, order preview, broker readiness, related
  strategy track record, decision history, audit trail, and a savable personal notes field.
- **TradingView** — private webhook URL + copy, JSON alert templates per market + copy, send
  test alert with result toast, connection status (not tested / connected / last alert), recent
  webhook log, common-mistakes tips, and rotate-webhook with confirmation.
- **Brokers** — broker cards + setup wizards (above), connected list with test/disconnect.
- **Risk Rules** — presets, grouped sections (alert mode, daily/trade limits, news/options
  filters, confirmation rules, live safety, strategies), plain-English helper text per rule,
  explicit Save with an unsaved-changes indicator, Reset to Default, last-saved timestamp,
  and a success toast.
- **Live Trading** — a 6-item checklist with fix-it buttons (terms acknowledged, live broker
  connected, admin approval granted, approval-only turned off, a market enabled, kill switch
  inactive) and a clear status banner (Locked / Ready-Approval Required / Enabled / Kill Switch
  Active). Expandable versioned legal documents with typed CONFIRM to acknowledge.
- **Performance** — signal counts, paper/live, win rate, strategy breakdown, best/worst time
  windows, Luna daily debrief, CSV export. Empty state until trades complete.
- **Profile & Settings** — tabs: Account, Trading Preferences, Notifications (with a test-
  notification button + quiet hours + urgent-only), AI & Data (provider selection + bring-your-
  own-key + usage summary), Security (change password, rotate webhook, disconnect brokers,
  disable live trading, kill switch, recent activity).
- **Admin Console** — tabs: Users (approve/disable/plan/role/live/markets), Live Approvals
  (per-user readiness grid: terms date, broker, admin approval, approval-only, markets, last
  activity, with enable/disable, force approval-only, reset terms, kill switch, expandable
  detail), Invites (generate/track codes), Usage & Cost (AI tokens, provider calls, cache hit
  rate, reset demo data), Audit Log, Kill Switch (global + asset-class + per-user).

## DEMO MODE (important for marketing) — a "Launch Demo Mode" button fires 6 realistic signals
(NQ buy, ES sell, AAPL buy, SPY call setup, BTC breakout, EUR/USD sell) through the real
webhook so they get scored and Luna-briefed like production. Admin can reset demo data.

## LEGAL — draft, versioned, acknowledgment-gated documents: General Trading Risk Disclosure,
Live Trading Terms of Use, AI/Luna Disclaimer, Broker Connection Disclosure, and separate
Options/Futures/Forex/Crypto risk disclosures. Mark every document "Draft — pending attorney
review before public launch. Not final legal language."

## COMPLIANCE POSITIONING — everywhere: user controls the final decision; app provides signal
management, market context, and risk controls; Luna is educational commentary; trading involves
risk; past performance doesn't guarantee results; live trading requires explicit opt-in. Never
imply guaranteed profits, risk-free trading, or automatic execution.

## BUILD ORDER (do these as separate steps so each is testable)
Phase 1: Supabase auth + profiles + admin approval + the design system + landing page + login/
signup/pending. Phase 2: database schema + RLS + TradingView webhook + signal pipeline + the
five asset engines + deterministic scoring + dashboard + signal cards + paper trading + mock
Luna. Phase 3: onboarding wizard + Risk Rules + Profile & Settings + Live Trading checklist +
Admin Console + Notification Center + demo mode. Phase 4: broker wizards + Alpaca adapter +
NinjaTrader bridge queue + real data/AI provider adapters + web push + email.

Start with Phase 1 now and confirm it works before moving on.

---

## Tips for using this with Lovable
- Lovable auto-provisions Supabase — accept the connection so RLS + edge functions work.
- After Phase 1, paste each subsequent phase as its own message ("Now do Phase 2: …") so
  Lovable stays focused and you can test between steps.
- For secrets (broker keys, AI keys, VAPID, Resend), add them in Lovable's Supabase edge-
  function secrets, never in frontend env.
- If Lovable defaults options/futures/forex execution to "live", remind it: paper first, live
  only behind the 6-point checklist.
- You already have a working reference implementation in this repo — if Lovable diverges on the
  scoring math or the safety gauntlet, point it back to the spec above.
