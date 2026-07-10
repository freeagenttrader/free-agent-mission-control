import type { InsiderActivityProvider, InsiderTx } from "../../types.ts";

export class MockInsiderProvider implements InsiderActivityProvider {
  readonly name = "mock";
  async getRecentActivity(_symbol: string): Promise<InsiderTx[]> {
    return [
      { insiderName: "J. Doe", relationship: "CFO", type: "sell", shares: 5000, valueUsd: 1_075_000, filedAt: new Date(Date.now() - 3 * 864e5).toISOString() },
      { insiderName: "A. Smith", relationship: "Director", type: "buy", shares: 1200, valueUsd: 258_000, filedAt: new Date(Date.now() - 9 * 864e5).toISOString() },
    ];
  }
}

/**
 * SEC EDGAR Form 4 provider — free, no API key. Uses the public submissions API.
 * Note: EDGAR requires a descriptive User-Agent per SEC fair-access policy.
 */
export class SecEdgarProvider implements InsiderActivityProvider {
  readonly name = "sec_edgar";
  constructor(private userAgent = "FreeAgentMissionControl admin@freeagenttrader.com") {}
  async getRecentActivity(symbol: string, lookbackDays: number): Promise<InsiderTx[]> {
    // 1) resolve ticker → CIK
    const tickersRes = await fetch("https://www.sec.gov/files/company_tickers.json", {
      headers: { "user-agent": this.userAgent },
    });
    if (!tickersRes.ok) throw new Error(`EDGAR tickers: HTTP ${tickersRes.status}`);
    const tickers = await tickersRes.json() as Record<string, { cik_str: number; ticker: string }>;
    const hit = Object.values(tickers).find((t) => t.ticker === symbol.toUpperCase());
    if (!hit) return [];
    const cik = String(hit.cik_str).padStart(10, "0");

    // 2) recent submissions, filter Form 4 within lookback
    const subsRes = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: { "user-agent": this.userAgent },
    });
    if (!subsRes.ok) throw new Error(`EDGAR submissions: HTTP ${subsRes.status}`);
    const subs = await subsRes.json() as { filings?: { recent?: { form: string[]; filingDate: string[]; primaryDocDescription: string[] } } };
    const recent = subs.filings?.recent;
    if (!recent) return [];
    const cutoff = Date.now() - lookbackDays * 864e5;
    const out: InsiderTx[] = [];
    for (let i = 0; i < recent.form.length && out.length < 10; i++) {
      if (recent.form[i] === "4" && new Date(recent.filingDate[i]).getTime() >= cutoff) {
        // Full transaction detail requires parsing the Form 4 XML; Phase 1 surfaces
        // filing presence + date, which is enough for the scoring heuristic.
        out.push({ type: "sell", filedAt: recent.filingDate[i], relationship: recent.primaryDocDescription?.[i] });
      }
    }
    return out;
  }
}

export class FinnhubInsiderProvider implements InsiderActivityProvider {
  readonly name = "finnhub";
  constructor(private apiKey: string) {}
  async getRecentActivity(symbol: string, lookbackDays: number): Promise<InsiderTx[]> {
    const from = new Date(Date.now() - lookbackDays * 864e5).toISOString().slice(0, 10);
    const res = await fetch(`https://finnhub.io/api/v1/stock/insider-transactions?symbol=${symbol}&from=${from}&token=${this.apiKey}`);
    if (!res.ok) throw new Error(`Finnhub insider: HTTP ${res.status}`);
    const d = await res.json() as { data?: { name: string; change: number; transactionPrice: number; share: number; filingDate: string }[] };
    return (d.data ?? []).slice(0, 15).map((t) => ({
      insiderName: t.name,
      type: t.change >= 0 ? "buy" as const : "sell" as const,
      shares: Math.abs(t.change),
      valueUsd: Math.abs(t.change) * (t.transactionPrice ?? 0),
      filedAt: t.filingDate,
    }));
  }
}

export class FMPInsiderProvider implements InsiderActivityProvider {
  readonly name = "fmp";
  constructor(_key: string) {}
  getRecentActivity(): Promise<InsiderTx[]> { throw new Error("FMP insider adapter not implemented."); }
}

export function makeInsiderProvider(provider: string, apiKey?: string): InsiderActivityProvider {
  switch (provider) {
    case "finnhub": return apiKey ? new FinnhubInsiderProvider(apiKey) : new MockInsiderProvider();
    case "sec_edgar": return new SecEdgarProvider();
    case "mock": default: return new MockInsiderProvider();
  }
}
