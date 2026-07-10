# Free Agent Mission Control

**TradingView signals. Market intelligence. Broker execution. You stay in control.**

A multi-market trade decision and execution platform: TradingView alerts become scored,
Luna-briefed missions that the trader approves, rejects, delays, paper trades, or routes
live to a connected broker — with server-enforced risk rules and a full audit trail.

## Repo map

```
docs/                      PRD, architecture, DB schema map, build/test plan, marketing
supabase/migrations/       0001_init.sql — full schema + indexes + RLS
supabase/functions/        Edge functions (Deno)
  _shared/                 Domain core: types, engines, scoring, providers, brokers, crypto
  tradingview-webhook/     Alert ingest (secret validation, dedupe, rate limit)
  process-signal/          Normalize → enrich → score → Luna → notify
  trade-decision/          Approve/paper/reject/delay + live gauntlet + broker connect
  nt8-bridge/              NinjaTrader 8 bridge poll/ack endpoint
  admin-actions/           Admin ops (approve users, plans, kill switches…)
ninjatrader/               FreeAgentBridge.cs — NT8 add-on
src/                       Next.js 14 App Router frontend (Tailwind, dark mission UI)
```

## Setup

### 1. Supabase

```bash
npm i -g supabase
supabase init            # if starting fresh; config.toml provided
supabase link --project-ref YOUR_PROJECT_REF
supabase db push         # applies migrations/0001_init.sql
```

Set function secrets (see `.env.example` for the full list):

```bash
openssl rand -hex 32     # -> CREDENTIALS_ENCRYPTION_KEY
supabase secrets set CREDENTIALS_ENCRYPTION_KEY=... APP_ORIGIN=http://localhost:3000 \
  MARKET_DATA_PROVIDER=mock NEWS_PROVIDER=mock ECON_PROVIDER=mock \
  INSIDER_PROVIDER=mock AI_PROVIDER=mock
```

Deploy functions (webhook must skip JWT verification — it authenticates via the per-user secret):

```bash
supabase functions deploy tradingview-webhook --no-verify-jwt
supabase functions deploy nt8-bridge --no-verify-jwt
supabase functions deploy process-signal trade-decision admin-actions scheduled-tasks
```

**Enable the scheduled jobs** (delayed-signal re-fire, signal expiry, paper auto-close,
live order polling). Migration 0002 schedules a pg_cron job that reads its target from
`internal_config` — insert your project values once in the SQL editor:

```sql
insert into internal_config (key, value) values
 ('functions_base_url', 'https://YOUR-PROJECT.supabase.co/functions/v1'),
 ('service_role_key',   'YOUR-SERVICE-ROLE-KEY');
```

**Web push:** generate VAPID keys (`npx web-push generate-vapid-keys`), set the
public key as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` on Vercel and both keys as function
secrets. Users click "Enable push" in the app sidebar.

### 2. Frontend

```bash
npm install
cp .env.example .env.local   # fill NEXT_PUBLIC_SUPABASE_URL + ANON_KEY
npm run dev                  # http://localhost:3000
```

Deploy to Vercel: import the repo, set the three `NEXT_PUBLIC_*` env vars, deploy.

### 3. Bootstrap your admin

Sign up in the app, then in the Supabase SQL editor:

```sql
update profiles set role = 'admin', status = 'approved' where email = 'you@example.com';
```

From then on, approve users from the in-app Admin Command page.

### 4. Connect TradingView

Dashboard → TradingView tab → copy your private webhook URL → paste into a TradingView
alert's Webhook URL field → paste a JSON template into the alert Message → Send test alert.

### 5. Go real (when ready)

- Providers: `supabase secrets set MARKET_DATA_PROVIDER=finnhub FINNHUB_API_KEY=... INSIDER_PROVIDER=sec_edgar AI_PROVIDER=claude CLAUDE_API_KEY=...`
- Alpaca: Brokers page → Alpaca → paste paper API keys → Test.
- NinjaTrader 8: Brokers page → NinjaTrader → copy bridge token → install `ninjatrader/FreeAgentBridge.cs` in NT8 → start the bridge window.
- Live trading: user accepts terms + risk disclosure, admin flips LIVE ON, user disables approval-only in Risk Settings. All five gates are enforced server-side.

## Tests

```bash
deno test supabase/functions/_shared/        # rule engine + fixtures (8 tests)
```

## Safety model (read before touching execution code)

1. Every live order passes the server-side gauntlet in `trade-decision/index.ts` — account approved, terms acknowledged, plan+profile live flags, asset class enabled, broker support, kill switches (us