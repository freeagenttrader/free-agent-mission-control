import type { EngineResult, RawAlert } from "../types.ts";
import { AssetEngine, fail, num, ok, str } from "./base.ts";

/**
 * Options engine — deliberately the most conservative.
 * Modes (meta.executionMode):
 *  - alert_only:          signal is informational, no order will be built
 *  - contract_suggestion: engine emits filter criteria; provider suggests candidates;
 *                         the user manually approves a specific contract
 * Live options execution additionally requires user + broker support, checked at decision time.
 */
export const optionsEngine: AssetEngine = {
  assetClass: "options",
  normalize(alert: RawAlert): EngineResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const underlying = (str(alert.underlying) ?? str(alert.symbol) ?? "").toUpperCase();
    if (!underlying) errors.push("Missing underlying ticker");

    const direction = String(alert.direction ?? "").toUpperCase();
    if (!["BULLISH", "BEARISH"].includes(direction)) errors.push("Missing or invalid direction (BULLISH/BEARISH)");

    const strategyType = str(alert.strategy_type) ?? (direction === "BULLISH" ? "long_call" : "long_put");
    const supported = ["long_call", "long_put"]; // spreads reserved for later phases
    if (!supported.includes(strategyType)) {
      warnings.push(`Strategy type '${strategyType}' not yet executable — treated as alert-only`);
    }

    const deltaMin = num(alert.delta_min) ?? 0.35;
    const deltaMax = num(alert.delta_max) ?? 0.55;
    if (deltaMin <= 0 || deltaMax > 1 || deltaMin >= deltaMax) errors.push("Invalid delta range");

    const maxSpreadPct = num(alert.max_bid_ask_spread_percent) ?? 10;
    const expirationRule = str(alert.expiration_rule) ?? "30-45 DTE";
    const dteMatch = expirationRule.match(/(\d+)\s*-\s*(\d+)\s*DTE/i);
    if (!dteMatch) warnings.push(`Could not parse expiration rule '${expirationRule}' — defaulting to 30-45 DTE`);
    const dteMin = dteMatch ? Number(dteMatch[1]) : 30;
    const dteMax = dteMatch ? Number(dteMatch[2]) : 45;

    if (errors.length) return fail(errors);

    const side = direction === "BULLISH" ? "BUY" : "BUY"; // long premium either way; short strategies later
    return ok({
      assetClass: "options",
      symbol: underlying,
      side,
      strategyName: str(alert.strategy) ?? "Options Strategy",
      timeframe: str(alert.timeframe),
      quantity: num(alert.quantity) ?? 1,
      quantityType: "contracts",
      meta: {
        direction,
        strategyType,
        optionType: direction === "BULLISH" ? "call" : "put",
        deltaMin, deltaMax,
        dteMin, dteMax,
        maxSpreadPct,
        entrySignal: str(alert.entry_signal),
        executionMode: supported.includes(strategyType) ? "contract_suggestion" : "alert_only",
        requiresLiquidityCheck: true,
        requiresEarningsCheck: true,
        requiresManualContractApproval: true,
      },
      warnings,
    });
  },
};
