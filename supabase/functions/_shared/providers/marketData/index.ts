// Market data providers: Mock (full), Finnhub (working), stubs for FMP,
// Polygon/Massive, Alpaca Data, TradeStation Data.
import type { AssetClass, EarningsInfo, MarketDataProvider, OptionsLiquidity, Quote, TrendInfo } from "../../types.ts";

// ------------------------------------------------------------------ mock ---
export class MockMarketDataProvider implements MarketDataProvider {
  readonly name = "mock";
  async getQuote(symbol: string): Promise<Quote> {
    const base = 100 + (symbol.charCodeAt(0) % 50) * 7;
    return { price: base, prevClose: base * 0.995, volume: 1_500_000, avgVolume: 1_200_000, bid: base - 0.02, ask: base + 0.02, asOf: new Date().toISOString() };
  }
  async getTrend(_s: string, _ac: AssetClass, timeframes: string[]): Promise<TrendInfo[]> {
    return timeframes.map((tf) => ({ timeframe: tf, direction: "up", strength: 0.7 }));
  }
  async getEarnings(_s: string): Promise<EarningsInfo> {
    return { nextEarningsDate: new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10), daysUntil: 14 };
  }
  async getOptionsLiquidity(_u: string): Promise<OptionsLiquidity> {
    return { avgSpreadPct: 4.2, totalOpenInterest: 25_000, totalVolume: 8_000, ivRank: 45 };
  }
}

// --------------------------------------------------------------- finnhub ---
export class FinnhubMarketDataProvider implements MarketDataProvider {
  readonly name = "finnhub";
  constructor(private apiKey: string) {}
  private async get(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
    const qs = new URLSearchParams({ ...params, token: this.apiKey });
    const res = await fetch(`https://finnhub.io/api/v1/${path}?${qs}`);
    if (!res.ok) throw new Error(`Finnhub ${path}: HTTP ${res.status}`);
    return await res.json();
  }
  async getQuote(symbol: string, _ac: AssetClass): Promise<Quote | null> {
    const d = await this.get("quote", { symbol });
    if (typeof d.c !== "number" || d.c === 0) return null;
    return { price: d.c as number, prevClose: d.pc as number, asOf: new Date().toISOString() };
  }
  async getTrend(symbol: string, _ac: AssetClass, timeframes: string[]): Promise<TrendInfo[]> {
    // Simple trend via candle closes vs SMA20 per timeframe
    const out: TrendInfo[] = [];
    for (const tf of timeframes) {
      const resolution = tf === "1h" ? "60" : tf === "1d" ? "D" : tf.replace("m", "");
      try {
        const to = Math.floor(Date.now() / 1000);
        const from = to - 60 * 60 * 24 * 10;
        const d = await this.get("stock/candle", { symbol, resolution, from: String(from), to: String(to) });
        const closes = (d.c as number[]) ?? [];
        if (closes.length >= 20) {
          const sma = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
          const last = closes[closes.length - 1];
          const dev = (last - sma) / sma;
          out.push({ timeframe: tf, direction: dev > 0.001 ? "up" : dev < -0.001 ? "down" : "sideways", strength: Math.min(1, Math.abs(dev) * 100) });
        }
      } catch { /* trend is best-effort */ }
    }
    return out;
  }
  async getEarnings(symbol: string): Promise<EarningsInfo | null> {
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
    const d = await this.get("calendar/earnings", { symbol, from, to });
    const first = (d.earningsCalendar as { date?: string }[] | undefined)?.[0];
    if (!first?.date) return { daysUntil: undefined };
    const daysUntil = Math.round((new Date(first.date).getTime() - Date.now()) / 864e5);
    return { nextEarningsDate: first.date, daysUntil };
  }
}

// ----------------------------------------------------------------- stubs ---
function stub(name: string, note: string): MarketDataProvider {
  const err = () => { throw new Error(`${name} market data adapter not implemented. ${note}`); };
  return {
    name,
    getQuote: err, getTrend: err,
  } as unknown as MarketDataProvider;
}
export const FinancialModelingPrepProvider = (key: string) => stub("fmp", "REST: https://site.financialmodelingprep.com/developer/docs");
export const PolygonMassiveProvider = (key: string) => stub("polygon", "REST/WS: https://polygon.io/docs");
export const AlpacaMarketDataProvider = (key: string) => stub("alpaca_data", "https://docs.alpaca.markets/docs/market-data-api");
export const TradeStationMarketDataProvider = (key: string) => stub("tradestation_data", "https://api.tradestation.com/docs");

// --------------------------------------------------------------- factory ---
export function makeMarketDataProvider(provider: string, apiKey?: string): MarketDataProvider {
  switch (provider) {
    case "finnhub": return apiKey ? new FinnhubMarketDataProvider(apiKey) : new MockMarketDataProvider();
    case "mock": default: return new MockMarketDataProvider();
  }
}
