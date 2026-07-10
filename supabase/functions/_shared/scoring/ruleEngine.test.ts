// deno test supabase/functions/_shared/scoring/ruleEngine.test.ts
import { scoreSignal } from "./ruleEngine.ts";
import type { ContextSnapshot, NormalizedSignal, RiskRules, ScoringInput } from "../types.ts";

const assert = (cond: boolean, msg: string) => { if (!cond) throw new Error(msg); };

const baseSignal: NormalizedSignal = {
  assetClass: "futures", symbol: "NQ", side: "BUY", strategyName: "Atlas ORB",
  entry: 22650.25, stop: 22620.25, target: 22710.25,
  quantity: 1, quantityType: "contracts",
  riskPerUnit: 30, estimatedRiskUsd: 600, rewardRiskRatio: 2,
  meta: {}, warnings: [],
};
// note: estimatedRiskUsd 600 < max_risk_per_trade below

const baseRules: RiskRules = {
  max_trades_per_day: 5, max_trades_per_strategy: 3, max_daily_loss: 500,
  max_risk_per_trade: 1000, max_position_size: 2,
  cooldown_after_loss_min: 15, cooldown_after_win_streak: null,
  block_duplicates: true, block_news_window: true,
  news_window_before_min: 30, news_window_after_min: 15,
  avoid_earnings: true, avoid_low_volume_options: true, max_bid_ask_spread_pct: 10,
  require_trend_alignment: false, require_volume_confirmation: false,
  approval_only: true, require_second_confirmation: true, custom_toggles: {},
};

const baseContext: ContextSnapshot = {
  symbol: "NQ",
  quote: { price: 22650, volume: 2_000_000, avgVolume: 1_500_000, asOf: new Date().toISOString() },
  trend: [{ timeframe: "1h", direction: "up" }],
  economicEvents: [],
  degraded: false, providersUsed: {},
};

const baseState: ScoringInput["state"] = {
  tradesToday: 0, tradesTodayForStrategy: 0, dailyPnl: 0,
  consecutiveWins: 0, isDuplicate: false, killSwitchActive: false, liveTradingEnabled: true,
};

function run(overrides: Partial<{ signal: Partial<NormalizedSignal>; rules: Partial<RiskRules>; context: Partial<ContextSnapshot>; state: Partial<ScoringInput["state"]> }> = {}) {
  return scoreSignal({
    signal: { ...baseSignal, ...overrides.signal },
    rules: { ...baseRules, ...overrides.rules },
    context: { ...baseContext, ...overrides.context },
    state: { ...baseState, ...overrides.state },
    mode: "balanced",
  });
}

Deno.test("clean signal scores A/B and is not blocked", () => {
  const r = run();
  assert(!r.blocked, "should not be blocked");
  assert(r.score >= 85, `expected >=85, got ${r.score}`); // 70 +10 trend +5 vol +5 no-news +5 RR
  assert(r.grade === "A", `expected A, got ${r.grade}`);
});

Deno.test("duplicate alert is hard-blocked", () => {
  const r = run({ state: { isDuplicate: true } });
  assert(r.blocked, "duplicate must block");
  assert(r.grade === "F", "duplicate grade F");
});

Deno.test("kill switch is hard-blocked", () => {
  const r = run({ state: { killSwitchActive: true } });
  assert(r.blocked && r.blockReasons.includes("Kill switch active"), "kill switch must block");
});

Deno.test("daily loss limit blocks; near-limit warns -25", () => {
  const atLimit = run({ state: { dailyPnl: -500 } });
  assert(atLimit.blocked, "at limit must block");
  const near = run({ state: { dailyPnl: -420 } });
  assert(!near.blocked, "near limit should not block");
  const check = near.checks.find((c) => c.name === "Daily loss limit");
  assert(check?.points === -25, `expected -25, got ${check?.points}`);
});

Deno.test("high-impact news inside window warns -20 in balanced mode", () => {
  const r = run({ context: { economicEvents: [{ event: "FOMC", impact: "high", eventTime: new Date(Date.now() + 25 * 60000).toISOString() }] } });
  const check = r.checks.find((c) => c.name === "High-impact news");
  assert(check?.status === "warning" && check.points === -20, "news should warn -20");
  assert(!r.blocked, "balanced mode does not block on news");
});

Deno.test("risk per trade over max is blocked", () => {
  const r = run({ signal: { estimatedRiskUsd: 5000 } });
  assert(r.blocked && r.blockReasons.some((b) => b.includes("max risk")), "over-risk must block");
});

Deno.test("opposing trend with require_trend_alignment blocks", () => {
  const r = run({
    context: { trend: [{ timeframe: "1h", direction: "down" }] },
    rules: { require_trend_alignment: true },
  });
  assert(r.blocked, "required alignment against trend must block");
});

Deno.test("grade boundaries", () => {
  // sanity of grade mapping via score outputs
  const clean = run();
  assert(["A", "B"].includes(clean.grade), "clean grade A/B");
  const warned = run({
    context: {
      trend: [{ timeframe: "1h", direction: "down" }],
      quote: { price: 22650, volume: 500_000, avgVolume: 1_500_000, asOf: new Date().toISOString() },
      economicEvents: [{ event: "CPI", impact: "high", eventTime: new Date(Date.now() + 10 * 60000).toISOString() }],
    },
  });
  assert(warned.score < clean.score, "warnings must lower score");
});
