# Free Agent Mission Control — Product Requirements Document

**Tagline:** TradingView signals. Market intelligence. Broker execution. You stay in control.

**Version:** 1.0 · **Owner:** Free Agent Trader · **Status:** Approved for build

---

## 1. Product Overview

Free Agent Mission Control (FAMC) is a multi-market **trade decision and execution platform**. It sits between a trader's TradingView strategies and their broker. Every TradingView alert becomes a *mission*: the platform normalizes it, enriches it with market intelligence (news, economic calendar, insider activity, volatility, liquidity), scores it against a deterministic rule engine and the user's own risk rules, has Luna (the AI analyst) explain it in plain English, and then waits for the trader to decide. Approved trades route to the trader's connected broker — paper or live. Everything is logged in an immutable audit trail.

FAMC is **not** an auto-trader and **not** financial advice. It is trade decision support: signal management, market context, risk controls, and user-approved execution. The human always pulls the trigger.

### Positioning statement

For active traders who run TradingView strategies across stocks, options, futures, crypto, and forex, Mission Control is the command center that turns raw alerts into fully-briefed, risk-checked, one-tap-executable missions — without ever taking the decision away from the trader.

## 2. Target Users

| Persona | Description | Primary need |
|---|---|---|
| **The Systematic Retail Trader** | Runs 2–5 TradingView strategies, trades futures (NQ/ES) or stocks. Often in a prop-firm evaluation. | Filter noise, enforce discipline (daily loss limits, news blackouts), fast approve/reject. |
| **The Options Swing Trader** | Trades directional options off 15m–daily signals. | Contract selection help, liquidity/IV/earnings guardrails. |
| **The Crypto/Forex Trader** | 24/7 or session-based markets, often multiple exchanges. | Position sizing, session awareness, volatility context. |
| **The Trading Educator / Coach** (future) | Runs a community; wants students to receive vetted signals with education attached. | Multi-user distribution, Luna explanations as teaching tool. |
| **The Free Agent Admin** | Operates the platform. | User approval, plan gating, live-trading gating, cost/usage visibility, kill switches. |

## 3. Core Use Cases

1. **Signal triage** — Alert fires; trader gets a push notification with score + one-line Luna read; approves, rejects, delays, or paper-trades from the signal card.
2. **Pre-trade risk enforcement** — Trader sets max daily loss, max trades/day, news blackout windows, cooldowns. Platform warns or blocks violating signals depending on mode.
3. **Options contract assistance** — Alert says "AAPL bullish, 30–45 DTE, 0.35–0.55 delta"; engine suggests candidate contracts filtered by spread/OI/earnings; trader approves a specific contract.
4. **Paper validation** — New strategy runs weeks in paper mode; performance dashboard shows would-have results before live enablement.
5. **Live execution** — Explicitly enabled trader approves a signal; order routes to Alpaca (or NT8 bridge, or another adapter); fills and order events stream back into the audit trail.
6. **Post-trade review** — Daily/weekly Luna debrief: what fired, what was approved/rejected/blocked and why, strategy performance, best/worst windows.
7. **Admin operations** — Approve waitlist users, assign plans, toggle live trading per user, watch provider/AI spend, flip kill switches.

## 4. Main Workflows

### 4.1 Signal lifecycle (the core loop)

```
TradingView alert fires
  → POST https://<domain>/functions/v1/tradingview-webhook/{userWebhookSecret}
  → Validate secret, payload, dedupe → persist raw alert (webhook_logs)
  → Identify user + strategy + asset class → normalize (asset engine)
  → Enrich: price/trend snapshot, news, economic calendar, insider activity,
    earnings, liquidity (provider adapters, cached)
  → Rule engine: run every check, compute deterministic score (rule_checks, trade_scores)
  → Mode gate: signal-only / balanced / strict / luna-review / custom
  → Luna summary (if enabled & plan allows) → luna_summaries
  → Notify user (in-app + web push + optional email)
  → User decision: APPROVE | REJECT | DELAY | PAPER | (LIVE if enabled)
  → Approved live: revalidate permissions + risk + duplicates → broker adapter
    previewOrder → placeOrder → order_events stream → audit_logs
  → Paper: PaperTradingAdapter simulated fill → paper_trades
  → Everything logged; performance dashboard updates
```

### 4.2 Onboarding

Choose markets → set risk profile → choose alert mode → connect TradingView (unique webhook URL + templates + test button) → connect broker (or stay paper) → choose AI/data options (Free Agent keys on paid plan, BYO keys, or mock) → send test alert → land on dashboard.

### 4.3 Live trading enablement (safety gate)

Paper-only by default → user requests live → acknowledges risk disclosure + terms → admin (or plan rule) enables `live_trading_enabled` → per-asset-class enablement → optional second-confirmation setting → live orders permitted.

## 5. Asset Classes

All five ship day one at the architecture level; each has a dedicated engine (validation, normalization, risk math, warnings, broker payload prep):

- **Futures** — tick size/value, contract mapping (NQ → NQZ25 etc. via broker adapter), session rules, prop-firm drawdown, max contracts, slippage checks.
- **Stocks** — shares or dollar sizing, earnings proximity, volume confirmation, news/insider checks, gap risk, shortability.
- **Options** — most conservative engine. Alert-only mode, contract-suggestion mode, manual contract approval; delta/IV/spread/OI/earnings filters; live execution only if explicitly enabled and broker supports it.
- **Crypto** — pair normalization, 24/7 sessions, %-of-account sizing, volatility context, exchange availability.
- **Forex** — pip value, lot sizing, spread checks, session awareness, high-impact news blackout, broker symbol mapping.

## 6. Broker Support Plan

| Broker | Phase | Status | Asset classes |
|---|---|---|---|
| Paper Trading (internal simulator) | 1 | **Full implementation** | All |
| Mock Broker (dev/testing) | 1 | **Full implementation** | All |
| **Alpaca** | 1–2 | **Working adapter** (paper endpoint P1, live P2) | Stocks, crypto (options as Alpaca expands) |
| **NinjaTrader 8 bridge** | 1 | **Working local bridge** (NT8 add-on polls approved orders) | Futures (user's own NT8 + connected broker) |
| TradeStation | 2–3 | Typed stub + OAuth scaffold | Stocks, options, futures |
| Tradovate | 3 | Typed stub | Futures |
| Interactive Brokers | 3 | Typed stub (Client Portal API) | All |
| Crypto exchange (ccxt-style) | 3 | Typed stub | Crypto |
| Robinhood | Only if official API viable | Stub behind feature flag | Stocks/options/crypto |

All adapters implement one `BrokerAdapter` interface (connect, getAccounts, getBalances, getPositions, validateOrder, previewOrder, placeOrder, cancelOrder, getOrderStatus, mapSymbol, supportsAssetClass, …). Brokers are data rows + adapters, never hard-coded assumptions.

## 7. Data Provider Plan

Provider-adapter pattern for four intelligence domains, each with a `Mock*Provider` (dev/demo, zero cost), at least one working low-cost provider, and typed stubs for the rest:

- **Market data:** Finnhub (working, free tier), FMP, Polygon/Massive, Alpaca Data, TradeStation Data (stubs).
- **News:** Finnhub news (working), Benzinga, FMP (stubs).
- **Economic calendar:** Finnhub economic (working), Trading Economics, FMP (stubs).
- **Insider activity:** SEC EDGAR Form 4 (working, free), Finnhub, FMP (stubs).

**Cost model:** mock providers for dev → user-provided keys for power users → Free Agent shared keys for paid plans, all behind per-user/per-plan rate limits, response caching (`signal_context_snapshots`, TTL-based cache table), snapshot reuse for nearby signals on the same symbol, and per-user usage logging surfaced in the admin dashboard.

## 8. AI / Luna Plan

Luna is the intelligence analyst, never the trader. She summarizes, explains checks and warnings, translates context into plain English, writes the "Mission Briefing," and produces daily debriefs. She **cannot** place trades, and she never receives broker secrets, credentials, or raw tokens — only a sanitized structured context object.

- Adapters: `OpenAIProvider`, `ClaudeProvider`, `GeminiProvider`, `MockAIProvider` behind one `AIProvider` interface with structured JSON output.
- Keys: Free Agent–owned (paid plans) or BYO key; AI-disabled mode falls back to a deterministic non-AI summary built from rule checks.
- Controls: plan-based call limits, token usage logging per user, cost tracking, rate limits, "no AI unless needed" (skip on blocked signals if configured).

## 9. Signal Modes

Signal Only (push everything, warn only) · Balanced (dedupe, basic risk, optional news warnings) · Strict (multi-confirmation, blocks news windows / bad liquidity / earnings danger / risk violations) · Luna Review (full enrichment + AI briefing before decision) · Custom (user-composed toggles). Modes are per-user with per-strategy overrides.

## 10. Risk Controls (user-configurable)

Max trades/day, max trades/strategy, max daily loss, max risk per trade, max position size (contracts/shares/%), cooldown after loss and after win streak, duplicate-alert blocking, high-impact-news blackout with configurable before/after window, earnings avoidance, options liquidity/spread minimums, trend-alignment requirement, volume-confirmation requirement, approval-only vs live, second confirmation before live orders, and the **emergency kill switch** (per user, per broker, per strategy, plus global admin switch). Kill switch and hard limits are enforced server-side and score `-100` (blocked) regardless of mode.

## 11. Admin Controls

Approve/disable users, invite codes, plan assignment, live-trading toggle per user, asset-class enablement per user, broker-integration enablement, provider settings and shared keys, default strategy templates, provider/AI usage and cost dashboards, audit log viewer, admin action log, global kill switch, manual access revocation. All admin actions are themselves audit-logged.

## 12. Security Requirements (summary — see Architecture doc §8)

RLS on every table; AES-GCM-encrypted broker tokens and provider keys in dedicated tables readable only by service role; zero secrets in the frontend; broker execution and provider calls backend-only; per-user webhook secrets with constant-time comparison; dedupe protection; rate limiting; strict input validation (zod); audit + admin logs; least-privilege roles; env-var config; live trading behind explicit opt-in + terms acknowledgment; paper mode always available; errors logged without secrets.

## 13. Compliance & Safety Positioning

Approved language: "trade decision support," "signal management," "market context," "risk controls," "user-approved execution." Prohibited: "guaranteed wins," "AI tells you exactly what to buy," "risk-free," "automatic profits." Product includes: risk disclosure placeholder, terms acknowledgment gate before live trading, persistent "You control the final decision" framing, disclaimer footer on all marketing and in-app surfaces. Luna's outputs are labeled educational/contextual.

## 14. Monetization Ideas

| Tier | Price idea | Includes |
|---|---|---|
| **Recruit** (free/waitlist) | $0 | Paper trading, 1 strategy, mock providers, signal-only mode, no AI |
| **Field Agent** | ~$29/mo | 5 strategies, BYO keys, all modes, basic Luna quota, 1 broker |
| **Operative** | ~$79/mo | Unlimited strategies, Free Agent data keys, full Luna, live execution, all brokers |
| **Command** (teams/coaches) | ~$199/mo | Multi-seat, student distribution, admin console, priority support |

Additional levers: annual discount, AI-usage add-on packs, affiliate program, prop-firm partnership bundles, white-label for educators.

## 15. Success Metrics

Activation: % of signups sending a successful test alert within 24h. Engagement: signals decided (not ignored) per active user. Trust: paper→live conversion rate. Revenue: free→paid conversion, churn. Cost: provider + AI spend per active user (target < 15% of ARPU). Safety: zero unauthorized live orders, zero secret leaks.

## 16. Out of Scope (v1)

Automated (no-approval) trading, strategy backtesting, social feed/copy trading, mobile native app (architecture-ready only), spread/multi-leg options execution (interface reserved), Robinhood (pending official API feasibility).
