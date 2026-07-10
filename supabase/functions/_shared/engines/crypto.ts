import type { EngineResult, RawAlert } from "../types.ts";
import { AssetEngine, checkLevels, fail, normalizeSide, num, ok, rr, str } from "./base.ts";

export const cryptoEngine: AssetEngine = {
  assetClass: "crypto",
  normalize(alert: RawAlert): EngineResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    let symbol = (str(alert.symbol) ?? "").toUpperCase().replace(/[:\s]/g, "");
    // Normalize BTCUSD → BTC/USD, keep BTC/USD as-is
    if (symbol && !symbol.includes("/")) {
      const quoteCurrencies = ["USDT", "USDC", "USD", "EUR", "BTC", "ETH"];
      const q = quoteCurrencies.find((c) => symbol.endsWith(c) && symbol.length > c.length);
      if (q) symbol = `${symbol.slice(0, symbol.length - q.length)}/${q}`;
    }
    if (!symbol || !/^[A-Z0-9]{2,10}\/[A-Z]{3,5}$/.test(symbol)) errors.push("Missing or invalid crypto pair (e.g. BTC/USD)");

    const side = normalizeSide(alert.side);
    if (!side) errors.push("Missing or invalid side (BUY/SELL)");

    const entry = num(alert.entry);
    const stop = num(alert.stop);
    const target = num(alert.target);
    const sizePct = num(alert.position_size_percent);
    const quantity = num(alert.quantity);

    if (sizePct === undefined && quantity === undefined) errors.push("Provide quantity or position_size_percent");
    if (sizePct !== undefined && (sizePct <= 0 || sizePct > 100)) errors.push("position_size_percent must be 0-100");
    if (side) errors.push(...checkLevels(side, entry, stop, target));
    if (stop === undefined) warnings.push("No stop — crypto volatility makes unstopped positions high risk");
    if (symbol.endsWith("/USDT") || symbol.endsWith("/USDC")) warnings.push("Stablecoin-quoted pair — confirm exchange availability");
    if (errors.length) return fail(errors);

    return ok({
      assetClass: "crypto",
      symbol,
      side: side!,
      strategyName: str(alert.strategy) ?? "Crypto Strategy",
      timeframe: str(alert.timeframe),
      entry, stop, target,
      quantity: quantity ?? sizePct!,
      quantityType: quantity !== undefined ? "contracts" : "percent",
      riskPerUnit: entry !== undefined && stop !== undefined ? Math.abs(entry - stop) : undefined,
      rewardRiskRatio: rr(side!, entry, stop, target),
      meta: { market24x7: true, requiresVolatilityCheck: true, positionSizePercent: sizePct },
      warnings,
    });
  },
};
