import type { AssetClass, EngineResult, NormalizedSignal, RawAlert } from "../types.ts";

export interface AssetEngine {
  readonly assetClass: AssetClass;
  /** Validate + normalize a raw TradingView alert into a NormalizedSignal. */
  normalize(alert: RawAlert): EngineResult;
}

export function fail(errors: string[]): EngineResult {
  return { ok: false, errors };
}

export function ok(signal: NormalizedSignal): EngineResult {
  return { ok: true, errors: [], signal };
}

export function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

export function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

export function normalizeSide(v: unknown): "BUY" | "SELL" | undefined {
  const s = String(v ?? "").toUpperCase();
  if (["BUY", "LONG", "B"].includes(s)) return "BUY";
  if (["SELL", "SHORT", "S"].includes(s)) return "SELL";
  return undefined;
}

/** Basic stop/target sanity relative to side. */
export function checkLevels(side: "BUY" | "SELL", entry?: number, stop?: number, target?: number): string[] {
  const errs: string[] = [];
  if (entry !== undefined && stop !== undefined) {
    if (side === "BUY" && stop >= entry) errs.push("Stop must be below entry for BUY");
    if (side === "SELL" && stop <= entry) errs.push("Stop must be above entry for SELL");
  }
  if (entry !== undefined && target !== undefined) {
    if (side === "BUY" && target <= entry) errs.push("Target must be above entry for BUY");
    if (side === "SELL" && target >= entry) errs.push("Target must be below entry for SELL");
  }
  return errs;
}

export function rr(side: "BUY" | "SELL", entry?: number, stop?: number, target?: number): number | undefined {
  if (entry === undefined || stop === undefined || target === undefined) return undefined;
  const risk = Math.abs(entry - stop);
  const reward = Math.abs(target - entry);
  return risk > 0 ? Number((reward / risk).toFixed(2)) : undefined;
}
