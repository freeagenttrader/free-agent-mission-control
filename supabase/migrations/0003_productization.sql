-- ============================================================================
-- 0003 — Productization pass (ADDITIVE ONLY — no existing structure changed)
--   1. Profile preference columns (experience, preferred market, paper balance,
--      notification + trading preference settings as jsonb)
--   2. Paper trade delete policy (paper account reset from Settings)
--   3. Fuller DRAFT legal documents (marked pending attorney review)
-- ============================================================================

-- --------------------------------------------------- 1. profile preferences --
alter table public.profiles
  add column if not exists experience_level text default 'intermediate',   -- beginner | intermediate | advanced
  add column if not exists preferred_market asset_class,
  add column if not exists paper_balance numeric(14,2) not null default 100000,
  add column if not exists notification_settings jsonb not null default '{
    "in_app": true, "push": true, "email": false,
    "new_signal": true, "blocked_signal": true, "trade_updates": true,
    "broker_failures": true, "news_warnings": true, "daily_summary": false,
    "quiet_hours_start": null, "quiet_hours_end": null, "urgent_only": false
  }'::jsonb,
  add column if not exists trading_preferences jsonb not null default '{
    "default_execution": "paper", "position_sizing": "fixed", "risk_preset": "balanced"
  }'::jsonb;

-- Existing RLS: profiles_own_update already allows users to edit these
-- (only role/status/plan_id/live_trading_enabled are frozen).

-- ------------------------------------------------ 2. paper account reset -----
drop policy if exists pt_own_del on public.paper_trades;
create policy pt_own_del on public.paper_trades for delete using (user_id = auth.uid());

-- ------------------------------------------------ 3. draft legal documents ---
-- Replaces the short placeholders with fuller DRAFT language.
-- Every document is explicitly marked: Draft — pending attorney review.
insert into public.legal_documents (id, version, title, body_md) values
('risk_disclosure', '2026-07-v2', 'General Trading Risk Disclosure',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH. NOT FINAL LEGAL LANGUAGE.\n\n1. SUBSTANTIAL RISK OF LOSS. Trading stocks, options, futures, forex, and crypto assets involves substantial risk. You may lose some or all of the money you commit, and in leveraged products (futures, forex, certain crypto derivatives, short options) you may lose MORE than your initial deposit and owe additional funds to your broker.\n\n2. PRODUCT-SPECIFIC RISK. Each market carries distinct risks: equities carry gap and halt risk; options carry total-premium loss, assignment, and accelerating time-decay risk; futures carry leverage and daily mark-to-market risk; forex carries leverage, spread, and rollover risk; crypto carries extreme volatility, exchange, custody, and 24/7 market risk. Expandable summaries of each appear below.\n\n3. VOLATILITY AND LIQUIDITY. Markets can move violently and without warning. Thin liquidity can make it impossible to exit at your intended price, or at all.\n\n4. SLIPPAGE AND EXECUTION. Stop and market orders are not guaranteed a fill price. News events, gaps, and fast markets can fill orders far from expected levels. Bracket stop/target orders may fail to attach or fail to execute.\n\n5. PAST PERFORMANCE. Past performance of any strategy, signal, score, or statistic shown in this application does not guarantee future results.\n\n6. INFORMATIONAL SIGNALS. Free Agent signal scores, rule checks, market context, and statistics are informational tools only. They are not recommendations to buy or sell any instrument and are not personalized investment advice.\n\n7. AI COMMENTARY. Luna summaries are automatically generated commentary and may be incomplete or wrong. They are not financial advice. See the AI Disclaimer.\n\n8. YOUR DECISIONS. Every trade approved through this application — paper or live — is your decision and your responsibility. Only trade with capital you can afford to lose.\n\n--- ASSET-SPECIFIC RISK SUMMARIES ---\n\nOPTIONS: Long options frequently expire worthless; you can lose 100% of premium quickly. Spreads have assignment and pin risk. Illiquid contracts have wide bid/ask spreads that create losses at entry.\n\nFUTURES: Contracts are highly leveraged; small price moves create large gains or losses. You are liable beyond posted margin. Daily settlement can trigger margin calls. Prop-firm accounts add drawdown-rule termination risk.\n\nFOREX: High leverage magnifies losses; spreads widen sharply around news; weekend gaps can jump past stops. Counterparty/dealer execution models vary by broker.\n\nCRYPTO: Prices can move 10%+ in minutes at any hour. Exchanges can halt, be hacked, or become insolvent. Stablecoins can de-peg. Regulatory action can freeze markets. There is no circuit breaker and no market close.'),

('terms', '2026-07-v2', 'Live Trading Terms of Use',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH. NOT FINAL LEGAL LANGUAGE.\n\n1. DECISION-SUPPORT SOFTWARE. Free Agent Mission Control ("the Application") is decision-support software. It is NOT a broker-dealer, NOT an investment adviser, NOT a commodity trading advisor, and NOT a fiduciary. No content within the Application constitutes investment, legal, or tax advice.\n\n2. ORDER AUTHORIZATION. When you approve a signal for live execution, or configure settings that permit routing, you authorize the Application to transmit that order to the brokerage account YOU connected. Every live order requires your explicit approval; the Application never initiates trades on its own.\n\n3. YOUR ORDERS, YOUR RESPONSIBILITY. You are solely responsible for every order transmitted from your account, including orders you approve in error. Monitor your brokerage account directly; do not rely solely on this Application for order and position status.\n\n4. BROKER CONTROLS EXECUTION. Final acceptance, rejection, execution price, and fill status are controlled by your broker and the market — not by the Application. Orders may be rejected, delayed, partially filled, or filled at prices different from those displayed.\n\n5. SYSTEM FAILURES. Software defects, hosting outages, webhook delays, broker API failures, and network interruptions can and will occur. These may cause missed entries, missed exits, unprotected positions, or duplicate orders, any of which can cause losses. You accept these risks when enabling live execution.\n\n6. SAFETY CONTROLS. Free Agent may suspend, restrict, or disable live trading for any account at any time for safety, compliance, or operational reasons, with or without notice. Kill-switch activation cancels routing of NEW orders but cannot recall orders already at your broker.\n\n7. NO PROFIT GUARANTEE. Free Agent makes no representation that the Application, any signal, score, or strategy will be profitable. Trading losses are expected and normal.\n\n8. FEES AND DATA. You are responsible for brokerage commissions, exchange fees, and any data or AI provider fees for keys you supply.\n\n9. ACKNOWLEDGMENT. By typing CONFIRM you acknowledge that you have read and accept these terms, the General Trading Risk Disclosure, the AI Disclaimer, and the Broker Connection Disclosure.'),

('ai_disclaimer', '2026-07-v1', 'AI / Luna Disclaimer',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH.\n\nLuna is an AI-generated commentary feature. Luna can be wrong. Summaries may contain errors, omissions, outdated information, or misinterpretations of market context. Luna does not independently verify facts beyond the data feeds connected to your account, does not know your full financial situation, and does not provide financial advice or recommendations. Luna cannot place, modify, or cancel trades. Deterministic rule checks — not AI — produce every score in this Application. Always review the underlying signal, rule checks, and your own analysis before making any trading decision.'),

('broker_disclosure', '2026-07-v1', 'Broker Connection Disclosure',
E'DRAFT — PENDING ATTORNEY REVIEW BEFORE PUBLIC LAUNCH.\n\nBy connecting a brokerage account you authorize the Application to communicate with that broker''s API on your behalf: reading balances, positions, and order status, and transmitting orders you explicitly approve. Credentials and tokens are encrypted at rest (AES-256) and are never displayed in your browser after entry. You may revoke any connection at any time from Brokers or Settings; revocation stops new orders but does not cancel orders already working at your broker. Your broker''s own terms of service, margin agreements, and fee schedules apply to all activity. The Application never takes custody of your funds — all assets remain at your broker. Broker APIs can fail, rate-limit, or lag; orders may be delayed or rejected. Test with paper trading before enabling live execution.')
on conflict (id) do update set
  version = excluded.version,
  title = excluded.title,
  body_md = excluded.body_md,
  updated_at = now();
