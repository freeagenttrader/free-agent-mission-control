import type { EngineResult, RawAlert } from "../types.ts";
import { AssetEngine, checkLevels, fail, normalizeSide, num, ok, rr, str } from "./base.ts";

export const stocksEngine: AssetEngine = {
  assetClass: "stocks",
  normalize(alert: RawAlert): EngineResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const symbol = (str(alert.symbol) ?? "").toUpperCase();
    if (!symbol || !/^[A-Z.\-]{1,10}$/.test(symbol)) errors.push("Missing or invalid ticker symbol");

    const side = normalizeSide(alert.side);
    if (!side) errors.push("Missing or invalid side (BUY/SELL)");

    const entry = num(alert.entry);
    const stop = num(alert.stop);
    const target = num(alert.target);
    const quantityType = alert.quantity_type === "dollars" ? "dollars" : "shares";
    const quantity = num(alert.quantity) ?? 0;

    if (quantity <= 0) errors.push("Quantity (shares or dollars) must be positive");
    if (side) errors.push(...checkLevels(side, entry, stop, target));
    if (stop === undefined) warnings.push("No stop provided — risk per trade cannot be enforced");
    if (side === "SELL") warnings.push("Short sale — shortability and borrow cost must be confirmed at broker");
    if (errors.length) return fail(errors);

    const riskPerUnit = entry !== undefined && stop !== undefined ? Math.abs(entry - stop) : undefined;
    let estimatedRiskUsd: number | undefined;
    if (riskPerUnit !== undefined) {
      const shares = quantityType === "shares" ? quantity : (entry ? quantity / entry : 0);
      estimatedRiskUsd = Number((riskPerUnit * shares).toFixed(2));
    }

    return ok({
      assetClass: "stocks",
      symbol,
      side: side!,
      strategyName: str(alert.strategy) ?? "Unknown Strategy",
      timeframe: str(alert.timeframe),
      entry, stop, target,
      quantity,
      quantityType,
      riskPerUnit,
      estimatedRiskUsd,
      rewardRiskRatio: rr(side!, entry, stop, target),
      meta: { requiresEarningsCheck: true, requiresInsiderCheck: true, requiresVolumeCheck: true, isShort: side === "SELL" },
      warnings,
    });
  },
};
