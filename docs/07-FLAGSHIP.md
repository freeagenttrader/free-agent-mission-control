# Flagship Pass — v6

## A. What changed

Turned the clean beta into a demo-ready flagship. Backend untouched except additive:
webhook, auth, engines, scoring, RLS, adapters, and every existing route preserved.

**New capabilities**
- **Demo Mode** — dashboard "Launch Demo Mode" fires 6 realistic signals (NQ, ES, AAPL, SPY call, BTC, EUR/USD) through your *real* webhook so they get scored + Luna-briefed like production. "Send Demo Signal" fires one. Admin → Usage → "Reset my demo data" clears them.
- **Setup Launchpad** — dashboard shows 10 named steps computed from real data (markets set, webhook tested, risk preset saved, notifications on, broker connected, first signal). Clickable, dismissible, saved to `profiles.trading_preferences`.
- **Notification Center** — `/notifications` with unread/all tabs, mark read, mark all read, clear read; bell icon + unread count in the top bar; test-notification button in Settings.
- **Signal Detail** — order preview, broker readiness, related strategy track record, personal notes (`signal_notes` table), full rule breakdown, Luna full briefing.
- **Broker wizards** — `BrokerWizard.tsx` step modal: Paper (balance → slippage), Alpaca (env → keys), NT8 (token → install → start), prepare-only for TradeStation/Tradovate/IBKR/crypto. Robinhood stays official-API-only.
- **Risk Rules** — presets (Conservative/Balanced/Aggressive/Custom), explicit **Save** with unsaved-changes indicator + last-saved timestamp + Reset to Default, grouped sections, helper text per rule (replaces silent autosave).
- **Live Trading** — 6-row checklist (terms, broker, admin approval, approval-only off, market enabled, kill switch inactive) with fix-it buttons and 4 status labels.
- **Legal** — 8 versioned documents (added standalone Options/Futures/Forex/Crypto risk disclosures), all marked Draft.
- **Admin** — Live Approvals rows expand to show broker connections, markets, approval-only, recent activity; asset-class kill switch; demo-data reset.
- **Landing page** — full rewrite: How It Works, 8 features, trust/safety grid, pricing tiers (Starter/Pro/Power Trader/Academy), FAQ ("Is this financial advice?", "Does it trade automatically?").
- **Mobile** — bottom nav bar (Dashboard/TradingView/Brokers/Alerts/Profile); signal cards show big stacked Paper/Reject/Approve buttons on phones.

## B. Files

**New:** `supabase/migrations/0004_flagship.sql`, `src/app/(app)/notifications/page.tsx`, `src/components/BrokerWizard.tsx`, `src/lib/demo.ts`

**Changed frontend:** `src/app/page.tsx`, `src/app/(app)/layout.tsx`, `src/app/(app)/dashboard/page.tsx`, `src/app/(app)/signals/[id]/page.tsx`, `src/app/(app)/brokers/page.tsx`, `src/app/(app)/strategies/page.tsx`, `src/app/(app)/live-access/page.tsx`, `src/app/(app)/profile/page.tsx`, `src/app/(app)/admin/page.tsx`, `src/components/SignalCard.tsx`, `src/app/globals.css` (added `.toggle-card-on`)

**Changed functions (redeploy):** `supabase/functions/trade-decision/index.ts` (test_notification, provider_key_list, rotate_webhook already present, asset-class kill check), `supabase/functions/admin-actions/index.ts` (reset_demo_data, asset_class kill scope)

## C. Migration / D. Env / E. Packages

Migration `0004_flagship.sql` — additive: `signal_notes` table + RLS, `notifications` delete policy, `kill_switches.asset_class` column, 4 asset-class legal docs. No new env vars. No new npm packages.

## F. Apply

```bash
cd free-agent-mission-control
supabase db push
supabase functions deploy trade-decision admin-actions
# notify.ts consumers already deployed in v5; no change needed here
npm run dev
```

## G. Test checklist

```bash
npx tsc --noEmit    # expect clean
npm run dev
```

1. **Signup/login/approval** — unchanged; verify still works.
2. **Onboarding** — markets step highlights + Continue unlocks (v5 fix); all 10 steps save.
3. **Dashboard** — Setup Launchpad shows real completion; "Launch Demo Mode" seeds 6 signals; metrics + Luna brief + risk bars populate.
4. **Demo signal** — appears in queue, scored + Luna-briefed; paper-tradeable.
5. **Signal detail** — open a signal → order preview, broker readiness, notes save, rule breakdown, audit.
6. **Paper trade / reject / delay** — from card and detail; Performance updates.
7. **Risk Rules** — click a preset → values change → "Unsaved changes" shows → Save → toast + timestamp; Reset to Default works.
8. **Profile** — every tab saves; "Send test notification" lands in the bell.
9. **Broker wizard** — Set up Alpaca → step modal → paper keys → Connect & Test; NT8 → token shown.
10. **Live Trading** — 6-row checklist, sign terms → row 1 ✓; status banner reflects state.
11. **Admin** — Live Approvals detail expands; enable/disable live; asset-class kill switch; reset demo data.
12. **Notifications** — bell count, mark read, clear.
13. **Mobile** — narrow the window: bottom nav appears, signal buttons stack full-width.

> All legal text remains Draft — pending attorney review before public launch.
