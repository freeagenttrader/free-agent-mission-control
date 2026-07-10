// ============================================================================
// Deterministic Trade Scoring Engine.
// AI explains the result; it NEVER produces the score. Every check is returned
// and persisted so every grade is explainable.
// Start 70. Additions/subtractions per PRD. -100 rules force a block.
// ============================================================================

import type { CheckStatus, RuleCheck, ScoreResult, ScoringInput } from "../types.ts";
import { gradeForScore } from "../types.ts";

const BASE_SCORE = 70;

function check(name: string, status: CheckStatus, points: number, detail?: string): RuleCheck {
  return { name, status, points, detail };
}

export function scoreSignal(input: ScoringInput): ScoreResult {
  const { signal, context, rules, mode, state } = input;
  const checks: RuleCheck[] = [];
  const blockReasons: string[] = [];

  // ------------------------------------------------ hard blocks (-100) -----
  checks.push(state.killSwitchActive
    ? check("Kill switch", "block", -100, "Kill switch is active")
    : check("Kill switch", "pass", 0));
  if (state.killSwitchActive) blockReasons.push("Kill switch active");

  checks.push(state.isDuplicate
    ? check("Duplicate alert", "block", -100, "Identical alert received within dedupe window")
    : check("Duplicate alert", "pass", 0));
  if (state.isDuplicate) blockReasons.push("Duplicate alert");

  // Live-trading disabled is only a hard block for live intent; recorded as info
  checks.push(state.liveTradingEnabled
    ? check("Live trading permission", "pass", 0)
    : check("Live trading permission", "warning", 0, "Live trading disabled — paper/approval only"));

  // ------------------------------------------------ risk-rule gates --------
  if (state.tradesToday >= rules.max_trades_per_day) {
    checks.push(check("Max trades per day", "block", -100, `${state.tradesToday}/${rules.max_trades_per_day} used`));
    blockReasons.push("Daily trade limit reached");
  } else {
    checks.push(check("Max trades per day", "pass", 0, `${state.tradesToday}/${rules.max_trades_per_day} used`));
  }

  if (state.tradesTodayForStrategy >= rules.max_trades_per_strategy) {
    checks.push(check("Max trades per strategy", "block", -100, `${state.tradesTodayForStrategy}/${rules.max_trades_per_strategy}`));
    blockReasons.push("Strategy trade limit reached");
  } else {
    checks.push(check("Max trades per strategy", "pass", 0));
  }

  // Daily loss: block at limit, -25 when within 80%
  const loss = Math.max(0, -state.dailyPnl);
  if (loss >= rules.max_daily_loss) {
    checks.push(check("Daily loss limit", "block", -100, `Loss $${loss.toFixed(0)} ≥ limit $${rules.max_daily_loss}`));
    blockReasons.push("Daily loss limit hit");
  } else if (loss >= rules.max_daily_loss * 0.8) {
    checks.push(check("Daily loss limit", "warning", -25, `Loss $${loss.toFixed(0)} near limit $${rules.max_daily_loss}`));
  } else {
    checks.push(check("Daily loss limit", "pass", 0, `$${loss.toFixed(0)} of $${rules.max_daily_loss}`));
  }

  if (signal.estimatedRiskUsd !== undefined && signal.estimatedRiskUsd > rules.max_risk_per_trade) {
    checks.push(check("Risk per trade", "block", -100, `Est. risk $${signal.estimatedRiskUsd} > max $${rules.max_risk_per_trade}`));
    blockReasons.push("Exceeds max risk per trade");
  } else if (signal.estimatedRiskUsd !== undefined) {
    checks.push(check("Risk per trade", "pass", 0, `Est. risk $${signal.estimatedRiskUsd}`));
  } else {
    checks.push(check("Risk per trade", "unknown", 0, "Risk not computable (missing stop)"));
  }

  if (signal.quantityType !== "percent" && signal.quantity > rules.max_position_size) {
    checks.push(check("Position size", "block", -100, `${signal.quantity} > max ${rules.max_position_size}`));
    blockReasons.push("Exceeds max position size");
  } else {
    checks.push(check("Position size", "pass", 0));
  }

  // Cooldown after loss
  if (state.lastLossAt && rules.cooldown_after_loss_min > 0) {
    const elapsedMin = (Date.now() - new Date(state.lastLossAt).getTime()) / 60000;
    if (elapsedMin < rules.cooldown_after_loss_min) {
      checks.push(check("Cooldown after loss", "block", -100, `${Math.ceil(rules.cooldown_after_loss_min - elapsedMin)} min remaining`));
      blockReasons.push("Cooldown after loss active");
    } else {
      checks.push(check("Cooldown after loss", "pass", 0));
    }
  } else {
    checks.push(check("Cooldown after loss", "pass", 0));
  }

  if (rules.cooldown_after_win_streak && state.consecutiveWins >= rules.cooldown_after_win_streak) {
    checks.push(check("Win-streak cooldown", "warning", -10, `${state.consecutiveWins} consecutive wins — overconfidence guard`));
  }

  // ------------------------------------------------ market context ---------
  // TradingView signal itself
  checks.push(check("TradingView signal", "pass", 0, `${signal.strategyName} · ${signal.timeframe ?? "n/a"}`));

  // Trend alignment
  const trend = context.trend?.find((t) => t.timeframe === "1h" || t.timeframe === "60") ?? context.trend?.[0];
  if (trend) {
    const aligned = (signal.side === "BUY" && trend.direction === "up") || (signal.side === "SELL" && trend.direction === "down");
    if (aligned) checks.push(check("Trend alignment", "pass", 10, `HTF trend ${trend.direction} confirms`));
    else if (trend.direction === "sideways") checks.push(check("Trend alignment", "warning", 0, "Higher timeframe sideways"));
    else if (rules.require_trend_alignment) {
      checks.push(check("Trend alignment", "block", -100, `HTF trend ${trend.direction} opposes ${signal.side} and alignment is required`));
      blockReasons.push("Trend alignment required but opposing");
    } else checks.push(check("Trend alignment", "warning", -10, `HTF trend ${trend.direction} opposes signal`));
  } else {
    checks.push(check("Trend alignment", "unknown", 0, "No trend data"));
  }

  // Volume confirmation
  const q = context.quote;
  if (q?.volume !== undefined && q?.avgVolume !== undefined && q.avgVolume > 0) {
    const rel = q.volume / q.avgVolume;
    if (rel >= 1) checks.push(check("Volume confirmation", "pass", 5, `Volume ${(rel * 100).toFixed(0)}% of average`));
    else if (rules.require_volume_confirmation) {
      checks.push(check("Volume confirmation", "block", -100, `Volume ${(rel * 100).toFixed(0)}% of average, confirmation required`));
      blockReasons.push("Volume confirmation required but weak");
    } else checks.push(check("Volume confirmation", "warning", -5, `Volume ${(rel * 100).toFixed(0)}% of average`));
  } else {
    checks.push(check("Volume confirmation", "unknown", 0, "No volume data"));
  }

  // High-impact news window
  const now = Date.now();
  const highImpact = (context.economicEvents ?? []).filter((e) => e.impact === "high").map((e) => ({
    ...e, deltaMin: (new Date(e.eventTime).getTime() - now) / 60000,
  })).filter((e) => e.deltaMin > -rules.news_window_after_min && e.deltaMin < rules.news_window_before_min);

  if (highImpact.length > 0) {
    const nearest = highImpact.sort((a, b) => Math.abs(a.deltaMin) - Math.abs(b.deltaMin))[0];
    const detail = `${nearest.event} in ${Math.round(nearest.deltaMin)} min`;
    if (rules.block_news_window && (mode === "strict" || mode === "custom")) {
      checks.push(check("High-impact news", "block", -100, detail));
      blockReasons.push(`High-impact news window: ${nearest.event}`);
    } else {
      checks.push(check("High-impact news", "warning", -20, detail));
    }
  } else {
    checks.push(check("High-impact news", "pass", 5, "No high-impact events in window"));
  }

  // Earnings (stocks/options)
  if (["stocks", "options"].includes(signal.assetClass)) {
    const days = context.earnings?.daysUntil;
    if (days !== undefined && days >= 0 && days <= 1) {
      if (rules.avoid_earnings && mode === "strict") {
        checks.push(check("Earnings risk", "block", -100, `Earnings in ${days} day(s)`));
        blockReasons.push("Earnings within danger window");
      } else {
        checks.push(check("Earnings risk", "warning", -15, `Earnings in ${days} day(s)`));
      }
    } else if (days !== undefined) {
      checks.push(check("Earnings risk", "pass", 0, `Next earnings in ${days} days`));
    } else {
      checks.push(check("Earnings risk", "unknown", 0, "No earnings data"));
    }
  }

  // Insider activity (stocks/options)
  if (["stocks", "options"].includes(signal.assetClass)) {
    const insiders = context.insider ?? [];
    const recentSells = insiders.filter((i) => i.type === "sell");
    const recentBuys = insiders.filter((i) => i.type === "buy");
    if (signal.side === "BUY" && recentSells.length >= 2 && recentSells.length > recentBuys.length) {
      checks.push(check("Insider activity", "warning", -10, `${recentSells.length} recent insider sells`));
    } else if (signal.side === "BUY" && recentBuys.length > 0) {
      checks.push(check("Insider activity", "pass", 0, `${recentBuys.length} recent insider buys`));
    } else if (insiders.length === 0) {
      checks.push(check("Insider activity", "unknown", 0, "No insider data"));
    } else {
      checks.push(check("Insider activity", "pass", 0));
    }
  }

  // Liquidity / spread
  if (signal.assetClass === "options") {
    const liq = context.optionsLiquidity;
    if (liq?.avgSpreadPct !== undefined) {
      if (liq.avgSpreadPct > rules.max_bid_ask_spread_pct) {
        if (rules.avoid_low_volume_options && mode === "strict") {
          checks.push(check("Options liquidity", "block", -100, `Avg spread ${liq.avgSpreadPct}% > max ${rules.max_bid_ask_spread_pct}%`));
          blockReasons.push("Options liquidity too poor");
        } else {
          checks.push(check("Options liquidity", "warning", -15, `Avg spread ${liq.avgSpreadPct}%`));
        }
      } else {
        checks.push(check("Options liquidity", "pass", 5, `Avg spread ${liq.avgSpreadPct}%`));
      }
    } else {
      checks.push(check("Options liquidity", "unknown", 0, "No chain data"));
    }
  } else if (q?.bid !== undefined && q?.ask !== undefined && q.price > 0) {
    const spreadPct = ((q.ask - q.bid) / q.price) * 100;
    if (spreadPct > 1) checks.push(check("Spread check", "warning", -15, `Spread ${spreadPct.toFixed(2)}% — thin market`));
    else checks.push(check("Spread check", "pass", 5, `Spread ${spreadPct.toFixed(3)}%`));
  }

  // Volatility regime
  if (context.volatility?.regime === "extreme") {
    checks.push(check("Volatility", "warning", -10, "Extreme volatility regime"));
  } else if (context.volatility?.regime) {
    checks.push(check("Volatility", "pass", 0, `Regime: ${context.volatility.regime}`));
  }

  // Strategy recent performance
  if (state.strategyRecentWinRate !== undefined) {
    if (state.strategyRecentWinRate >= 0.6) checks.push(check("Strategy performance", "pass", 5, `${(state.strategyRecentWinRate * 100).toFixed(0)}% recent win rate`));
    else if (state.strategyRecentWinRate < 0.35) checks.push(check("Strategy performance", "warning", -5, `${(state.strategyRecentWinRate * 100).toFixed(0)}% recent win rate`));
    else checks.push(check("Strategy performance", "pass", 0));
  }

  // Reward:risk bonus
  if (signal.rewardRiskRatio !== undefined) {
    if (signal.rewardRiskRatio >= 2) checks.push(check("Reward:risk", "pass", 5, `${signal.rewardRiskRatio}:1`));
    else if (signal.rewardRiskRatio < 1) checks.push(check("Reward:risk", "warning", -5, `${signal.rewardRiskRatio}:1 — risking more than target`));
    else checks.push(check("Reward:risk", "pass", 0, `${signal.rewardRiskRatio}:1`));
  }

  // Degraded data caution
  if (context.degraded) {
    checks.push(check("Data quality", "warning", -5, "Some providers unavailable — context incomplete"));
  }

  // ------------------------------------------------ tally ------------------
  const raw = BASE_SCORE + checks.reduce((sum, c) => sum + c.points, 0);
  const hardBlocked = checks.some((c) => c.points <= -100) || blockReasons.length > 0;
  const score = Math.max(0, Math.min(100, raw));
  const blocked = hardBlocked || raw < 40 && mode === "strict";

  return {
    score: hardBlocked ? Math.min(score, 0) : score,
    grade: hardBlocked ? "F" : gradeForScore(score),
    blocked,
    blockReasons,
    checks,
  };
}
