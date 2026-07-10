-- ============================================================================
-- 0004 — Flagship pass (ADDITIVE ONLY)
--   1. signal_notes: personal notes on the signal detail page
--   2. notifications: delete policy (clear from Notification Center)
--   3. kill_switches: asset_class scope
--   4. Standalone asset-class risk disclosures (8-document legal set)
-- ============================================================================

-- --------------------------------------------------------- 1. signal notes --
create table if not exists public.signal_notes (
  signal_id  uuid primary key references public.signals(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  note       text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.signal_notes enable row level security;
drop policy if exists sn_own on public.signal_notes;
create policy sn_own on public.signal_notes for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ------------------------------------------------ 2. clear notifications ----
drop policy if exists notif_own_del on public.notifications;
create policy notif_own_del on public.notifications for delete using (user_id = auth.uid());

-- ------------------------------------------------ 3. asset-class kill scope -
alter table public.kill_switches add column if not exists asset_class asset_class;

-- ------------------------------------------------ 4. asset-class legal docs -
insert into public.legal_documents (id, version, title, body_md) values
('options_risk', '2026-07-v1', 'Options Risk Disclosure',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH.\n\nOptions are complex instruments and are not suitable for all investors.\n\n1. TOTAL LOSS OF PREMIUM. Long calls and puts frequently expire worthless. You can lose 100% of the amount paid, quickly.\n2. TIME DECAY. Option value erodes every day (theta). A correct directional view can still lose money if the move comes too late.\n3. LIQUIDITY AND SPREADS. Illiquid contracts trade with wide bid/ask spreads; you may pay a significant cost simply entering and exiting.\n4. ASSIGNMENT RISK. Short option positions can be assigned at any time before expiration, creating stock or futures positions you did not plan for.\n5. VOLATILITY RISK. Implied volatility changes can overwhelm price movement (vega risk), especially around earnings and economic events.\n6. EXPIRATION AND PIN RISK. Positions near the strike at expiration carry unpredictable exercise/assignment outcomes.\n\nBefore trading options, read the OCC document "Characteristics and Risks of Standardized Options."'),

('futures_risk', '2026-07-v1', 'Futures Risk Disclosure',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH.\n\nFutures trading involves substantial leverage and is not suitable for all investors.\n\n1. LEVERAGE. Futures control large notional value with small margin. Small price moves create large gains or losses. You can lose MORE than your initial margin and owe your broker additional funds.\n2. DAILY SETTLEMENT. Positions are marked to market daily; losses are debited immediately and can trigger margin calls or forced liquidation at the worst possible time.\n3. VOLATILITY EVENTS. Economic releases (CPI, FOMC, NFP) can move index futures violently in seconds, gapping through stop orders.\n4. SESSION RISK. Overnight and holiday sessions have thinner liquidity and wider spreads.\n5. PROP-FIRM ACCOUNTS. Evaluation/funded accounts add contractual drawdown rules; a single violation can terminate the account regardless of your market view.\n6. CONTRACT SPECIFICATIONS. Tick values differ by contract (e.g., NQ $5/tick, MNQ $0.50/tick). Sizing errors multiply risk.'),

('forex_risk', '2026-07-v1', 'Forex Risk Disclosure',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH.\n\nOff-exchange foreign currency trading carries a high level of risk.\n\n1. LEVERAGE. Retail forex commonly offers 30:1 to 50:1 leverage (or higher offshore). Losses are magnified accordingly and can exceed deposits.\n2. SPREAD AND EXECUTION. Spreads widen dramatically around news; stop orders can fill far from requested levels. Dealer execution models vary and may not route to a central exchange.\n3. WEEKEND GAPS. Markets close Friday and can reopen Monday far from the prior price, jumping past protective stops.\n4. ROLLOVER COSTS. Holding positions past 5pm ET incurs swap/rollover charges that accumulate.\n5. COUNTERPARTY RISK. Your funds are held by the broker/dealer; their solvency matters.'),

('crypto_risk', '2026-07-v1', 'Crypto Risk Disclosure',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH.\n\nDigital asset trading is exceptionally volatile and largely unregulated.\n\n1. EXTREME VOLATILITY. Prices routinely move 5–20% in hours, at any time of day — there is no market close and no circuit breaker.\n2. EXCHANGE RISK. Exchanges can halt withdrawals, be hacked, or become insolvent. Assets held on an exchange are exposed to that platform''s failure.\n3. STABLECOIN RISK. Stablecoins can de-peg from their reference currency, affecting quoted pairs and collateral value.\n4. REGULATORY RISK. Government action can restrict trading, freeze assets, or delist tokens with little warning.\n5. IRREVERSIBILITY. Blockchain transactions cannot be reversed; operational mistakes are typically permanent.\n6. 24/7 MARKETS. Risk continues while you sleep. Use position sizes that respect around-the-clock exposure.')
on conflict (id) do update set
  version = excluded.version, title = excluded.title,
  body_md = excluded.body_md, updated_at = now();
