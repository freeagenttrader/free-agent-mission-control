import type { EngineResult, RawAlert } from "../types.ts";
import { AssetEngine, checkLevels, fail, normalizeSide, num, ok, rr, str } from "./base.ts";

/** Contract specs for common CME/CBOT/NYMEX/COMEX futures. Extendable via DB later. */
export const CONTRACT_SPECS: Record<string, { tickSize: number; tickValue: number; name: string }> = {
  NQ:  { tickSize: 0.25,   tickValue: 5,     name: "E-mini Nasdaq-100" },
  MNQ: { tickSize: 0.25,   tickValue: 0.5,   name: "Micro Nasdaq-100" },
  ES:  { tickSize: 0.25,   tickValue: 12.5,  name: "E-mini S&P 500" },
  MES: { tickSize: 0.25,   tickValue: 1.25,  name: "Micro S&P 500" },
  YM:  { tickSize: 1,      tickValue: 5,     name: "E-mini Dow" },
  MYM: { tickSize: 1,      tickValue: 0.5,   name: "Micro Dow" },
  RTY: { tickSize: 0.1,    tickValue: 5,     name: "E-mini Russell 2000" },
  M2K: { tickSize: 0.1,    tickValue: 0.5,   name: "Micro Russell 2000" },
  CL:  { tickSize: 0.01,   tickValue: 10,    name: "Crude Oil" },
  MCL: { tickSize: 0.01,   tickValue: 1,     name: "Micro Crude Oil" },
  GC:  { tickSize: 0.1,    tickValue: 10,    name: "Gold" },
  MGC: { tickSize: 0.1,    tickValue: 1,     name: "Micro Gold" },
  SI:  { tickSize: 0.005,  tickValue: 25,    name: "Silver" },
  ZB:  { tickSize: 0.03125, tickValue: 31.25, name: "30-Year T-Bond" },
  ZN:  { tickSize: 0.015625, tickValue: 15.625, name: "10-Year T-Note" },
  "6E": { tickSize: 0.00005, tickValue: 6.25, name: "Euro FX" },
};

export const futuresEngine: AssetEngine = {
  assetClass: "futures",
  normalize(alert: RawAlert): EngineResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const symbol = (str(alert.symbol) ?? str(alert.contract) ?? "").toUpperCase().replace(/[0-9!]+$/, "");
    if (!symbol) errors.push("Missing symbol/contract");

    const side = normalizeSide(alert.side);
    if (!side) errors.push("Missing or invalid side (BUY/SELL)");

    const entry = num(alert.entry);
    const stop = num(alert.stop);
    const target = num(alert.target);
    const quantity = num(alert.quantity) ?? 1;

    if (entry === undefined) errors.push("Futures alerts require entry");
    if (stop === undefined) errors.push("Futures alerts require stop (risk cannot be computed without it)");
    if (quantity <= 0 || !Number.isInteger(quantity)) errors.push("Quantity must be a positive integer number of contracts");
    if (side) errors.push(...checkLevels(side, entry, stop, target));
    if (errors.length) return fail(errors);

    const spec = CONTRACT_SPECS[symbol];
    if (!spec) warnings.push(`Unknown contract spec for ${symbol} — risk in ticks estimated as price points`);

    // tick alignment check
    if (spec && entry !== undefined) {
      const rem = Math.abs(entry / spec.tickSize - Math.round(entry / spec.tickSize));
      if (rem > 1e-6) warnings.push(`Entry ${entry} not aligned to tick size ${spec.tickSize}`);
    }

    const riskPerUnit = entry !== undefined && stop !== undefined ? Math.abs(entry - stop) : undefined;
    const estimatedRiskUsd = spec && riskPerUnit !== undefined
      ? Number(((riskPerUnit / spec.tickSize) * spec.tickValue * quantity).toFixed(2))
      : undefined;

    return ok({
      assetClass: "futures",
      symbol,
      side: side!,
      strategyName: str(alert.strategy) ?? "Unknown Strategy",
      timeframe: str(alert.timeframe),
      session: str(alert.session),
      entry, stop, target,
      quantity,
      quantityType: "contracts",
      riskPerUnit,
      estimatedRiskUsd,
      rewardRiskRatio: rr(side!, entry, stop, target),
      meta: {
        tickSize: spec?.tickSize,
        tickValue: spec?.tickValue,
        contractName: spec?.name,
        riskTicks: spec && riskPerUnit !== undefined ? Math.round(riskPerUnit / spec.tickSize) : undefined,
      },
      warnings,
    });
  },
};
