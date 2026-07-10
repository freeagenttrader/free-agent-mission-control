import type { AssetClass, RawAlert } from "../types.ts";
import type { AssetEngine } from "./base.ts";
import { futuresEngine } from "./futures.ts";
import { stocksEngine } from "./stocks.ts";
import { optionsEngine } from "./options.ts";
import { cryptoEngine } from "./crypto.ts";
import { forexEngine } from "./forex.ts";

const ENGINES: Record<AssetClass, AssetEngine> = {
  futures: futuresEngine,
  stocks: stocksEngine,
  options: optionsEngine,
  crypto: cryptoEngine,
  forex: forexEngine,
};

export function getEngine(ac: AssetClass): AssetEngine {
  return ENGINES[ac];
}

/** Infer asset class when the alert omits it (best effort, never overrides explicit). */
export function detectAssetClass(alert: RawAlert): AssetClass | null {
  const explicit = String(alert.asset_class ?? "").toLowerCase();
  if (["futures", "stocks", "options", "crypto", "forex"].includes(explicit)) return explicit as AssetClass;
  if (alert.underlying || alert.direction || alert.delta_min !== undefined) return "options";
  const sym = String(alert.symbol ?? "").toUpperCase();
  if (/^[A-Z]{3}\/[A-Z]{3}$/.test(sym) || (/^[A-Z]{6}$/.test(sym) && !/USD[TC]/.test(sym))) return "forex";
  if (sym.includes("/") || /USDT?$|USDC$|^BTC|^ETH/.test(sym)) return "crypto";
  if (alert.contract || alert.lot_size === undefined && /^(NQ|MNQ|ES|MES|YM|MYM|RTY|M2K|CL|MCL|GC|MGC|SI|ZB|ZN|6[A-Z])$/.test(sym)) return "futures";
  if (/^[A-Z.\-]{1,10}$/.test(sym)) return "stocks";
  return null;
}

export { futuresEngine, stocksEngine, optionsEngine, cryptoEngine, forexEngine };
export type { AssetEngine };
