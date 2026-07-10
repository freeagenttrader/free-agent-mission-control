# Productization Pass — v5 (Premium SaaS Upgrade)

## A. What changed and why

The app worked but read like a developer terminal. This pass keeps every working backend
system (auth, webhook, engines, scoring, RLS, adapters, deployed function contracts) and
rebuilds the experience layer: guided onboarding, a real settings center, notification
preferences with quiet hours, a checklist-driven live-trading workflow on both the user and
admin side, draft legal language, richer broker setup flows, an informative dashboard, and a
softer premium visual system (readable Inter body text, minimal military jargon, Free Agent
flavor kept in microcopy like "Luna's Read", "Risk Check", "Kill Switch").

## B. UX flows (as now implemented)

- **New user:** signup (+ optional invite code auto-approval) → admin approval → 10-step
  onboarding wizard (welcome → markets → trading mode → strictness → TradingView w/ status +
  test → broker (skippable) → risk preset → notifications incl. push permission → demo signal
  → dashboard). Progress persists in `profiles.onboarding_step`; the dashboard shows a
  "Finish setting up" bar until complete.
- **Daily flow:** Dashboard = status cards (signals, pending, live/paper, P/L) + Luna Market
  Brief + Risk Check progress bars + broker/events panel + needs-review queue with one-tap
  paper/reject/delay and hold-style live confirm.
- **Live trading:** user page is a 4-item checklist (terms → broker → admin approval →
  approval-only off) with a final status banner; admin has a Live Approvals tab showing the
  same 4 checks per user plus enable/disable, force approval-only, reset terms, per-market
  toggles, and user kill switch. Server re-verifies everything on every order.
- **Notifications:** in-app (always, category-gated) → browser push (opt-in, quiet-hours and
  urgent-only aware) → email (Resend if configured, mock-log mode otherwise) → mobile push
  slot reserved in the same settings model.

## C. Design system

Colors: void `#04090F` (bg), panel `#071322`, panel2 `#0B1D33`, line `#14324D`, intel cyan
`#2DD4F0` (primary), mission green `#2EE6A8` (approve/positive), amber `#FFB640` (warning),
danger `#FF5470`, luna violet `#9D8CFF`, ink `#EAF6FF`, muted `#7E97AD`.
Type: Inter 15px body (readable), Chakra Petch for brand headings only, JetBrains Mono for
numbers. Cards: rounded-xl, 1px line borders; corner-bracket `hud-frame` reserved for hero
panels. Buttons: `.btn-primary` (solid cyan), `.btn-approve/.btn-reject/.btn-intel/.btn-neutral/.btn-luna`.
Badges: `.chip-secure/.chip-warn/.chip-danger/.chip-classified/.chip-ghost/.chip-luna`.
Every page has a guiding empty state. Mobile: single column, horizontal-scroll nav, large targets.

## D. Files changed in this pass

**New files**
- `supabase/migrations/0003_productization.sql` — profile preference columns
  (`experience_level`, `preferred_market`, `paper_balance`, `notification_settings` jsonb,
  `trading_preferences` jsonb), paper-trade delete policy (paper reset), full DRAFT legal
  documents (terms v2, risk disclosure v2 w/ asset-class sections, AI disclaimer, broker
  disclosure). Additive only.
- `src/app/(app)/profile/page.tsx` — Profile & Settings center (Account / Trading /
  Notifications / AI & Data / Security).

**Replaced frontend files**
- `src/app/globals.css`, `src/app/(app)/layout.tsx` (nav: Dashboard, TradingView, Brokers,
  Risk Rules, Live Trading, Performance, Profile & Settings, Admin Console)
- `src/app/(app)/onboarding/page.tsx`, `src/app/(app)/dashboard/page.tsx`,
  `src/app/(app)/live-access/page.tsx`, `src/app/(app)/brokers/page.tsx`,
  `src/app/(app)/admin/page.tsx`, `src/components/SignalCard.tsx`
- Patched: `src/app/(app)/performance/page.tsx` (Luna Debrief + empty state),
  `src/app/(app)/tradingview/page.tsx` (common-mistakes card)

**Updated edge functions (redeploy required)**
- `supabase/functions/admin-actions/index.ts` — new actions: `force_approval_only`, `reset_terms`
- `supabase/functions/trade-decision/index.ts` — new actions: `rotate_webhook`, `provider_key_delete`
- `supabase/functions/_shared/notify.ts` — honors per-user notification settings, quiet
  hours, urgent-only; email via Resend or mock-log mode

**Unchanged:** all engines, scoring, providers, brokers adapters, webhook handler,
process-signal, scheduled-tasks, nt8-bridge, migrations 0001/0002, auth flow, RLS.

## E. New environment variables (optional)

- `RESEND_API_KEY` — enables real email alerts (omit = mock/email-log mode)
- `EMAIL_FROM` — e.g. `Mission Control <alerts@freeagenttrader.com>`

No new npm packages.

## F. Apply the update

```bash
cd free-agent-mission-control
supabase db push                       # applies 0003 (additive)
supabase functions deploy trade-decision admin-actions
# notify.ts is shared — redeploy its consumers:
supabase functions deploy process-signal scheduled-tasks nt8-bridge
npm run dev                            # frontend needs no new packages
```

## G. Test checklist

1. **Typecheck/build:** `npx tsc --noEmit` then `npm run build`.
2. **Signup:** new email → pending page → approve in Admin Console → Users. With an invite
   code (Admin → Invites → Generate) signup should skip straight to onboarding.
3. **Onboarding:** walk all 10 steps; confirm risk preset lands in Risk Rules and the
   demo signal appears on the dashboard scored + Luna-briefed.
4. **TradingView:** copy webhook → Send test alert → ACCEPTED row in Recent activity.
5. **Paper trading:** on a pending signal press Paper Trade → paper_trades row + notification;
   Performance fills in; reset paper account from Profile → Trading.
6. **Notifications:** enable push via 🔔 → send demo signal → browser notification arrives;
   set quiet hours to now → info pushes stop, in-app feed continues.
7. **Live approval workflow:** user signs terms on Live Trading (checklist item 1 turns ✓) →
   Admin → Live Approvals shows readiness 1/4 → connect Alpaca paper (2/4) → Enable live
   (3/4) → user turns off approval-only (4/4) → banner flips to ACTIVE. Verify a live
   attempt before completing the checklist is rejected server-side with a clear reason.
8. **Security:** rotate webhook secret in Profile → Security; old URL must 401.
   Kill switch on → signal card shows "Live paused"; release → normal.

> Legal note: all disclosure/terms text is explicitly marked **Draft — pending attorney
> review before public launch**. Have counsel review before charging customers.
