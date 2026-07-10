import type { EngineResult, RawAlert } from "../types.ts";
import { AssetEngine, checkLevels, fail, normalizeSide, num, ok, rr, str } from "./base.ts";

const JPY_PAIRS = /JPY/;

export const forexEngine: AssetEngine = {
  assetClass: "forex",
  normalize(alert: RawAlert): EngineResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    let symbol = (str(alert.symbol) ?? "").toUpperCase().replace(/[\s:]/g, "");
    if (symbol.length === 6 && !symbol.includes("/")) symbol = `${symbol.slice(0, 3)}/${symbol.slice(3)}`;
    if (!/^[A-Z]{3}\/[A-Z]{3}$/.test(symbol)) errors.push("Missing or invalid forex pair (e.g. EUR/USD)");

    const side = normalizeSide(alert.side);
    if (!side) errors.push("Missing or invalid side (BUY/SELL)");

    const entry = num(alert.entry);
    const stop = num(alert.stop);
    const target = num(alert.target);
    const lotSize = num(alert.lot_size) ?? 0.01;

    if (lotSize <= 0 || lotSize > 100) errors.push("lot_size must be between 0.01 and 100");
    if (side) errors.push(...checkLevels(side, entry, stop, target));
    if (stop === undefined) warnings.push("No stop provided — leveraged forex without a stop is high risk");
    if (errors.length) return fail(errors);

    // pip math: 0.0001 for most pairs, 0.01 for JPY-quoted
    const pipSize = JPY_PAIRS.test(symbol.split("/")[1]) ? 0.01 : 0.0001;
    const pipValuePerStdLot = 10; // USD approx for USD-quoted pairs; broker refines at preview
    const riskPips = entry !== undefined && stop !== undefined ? Math.abs(entry - stop) / pipSize : undefined;
    const estimatedRiskUsd = riskPips !== undefined ? Number((riskPips * pipValuePerStdLot * lotSize).toFixed(2)) : undefined;

    return ok({
      assetClass: "forex",
      symbol,
      side: side!,
      strategyName: str(alert.strategy) ?? "Forex Strategy",
      timeframe: str(alert.timeframe),
      session: str(alert.session),
      entry, stop, target,
      quantity: lotSize,
      quantityType: "lots",
      riskPerUnit: entry !== undefined && stop !== undefined ? Math.abs(entry - stop) : undefined,
      estimatedRiskUsd,
      rewardRiskRatio: rr(side!, entry, stop, target),
      meta: {
        pipSize,
        riskPips: riskPips !== undefined ? Math.round(riskPips) : undefined,
        pipValueApprox: pipValuePerStdLot * lotSize,
        requiresEconNewsCheck: true,
        requiresSpreadCheck: true,
        leverageWarning: "Margin/leverage checked at broker preview",
      },
      warnings,
    });
  },
};
