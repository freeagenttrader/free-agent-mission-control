import type { NewsHeadline, NewsProvider } from "../../types.ts";

export class MockNewsProvider implements NewsProvider {
  readonly name = "mock";
  async getHeadlines(symbol: string): Promise<NewsHeadline[]> {
    return [
      { headline: `${symbol} extends gains as sector momentum continues`, source: "MockWire", sentiment: "positive", publishedAt: new Date(Date.now() - 36e5).toISOString() },
      { headline: `Analysts split on ${symbol} valuation after run-up`, source: "MockWire", sentiment: "neutral", publishedAt: new Date(Date.now() - 72e5).toISOString() },
    ];
  }
}

export class FinnhubNewsProvider implements NewsProvider {
  readonly name = "finnhub";
  constructor(private apiKey: string) {}
  async getHeadlines(symbol: string, lookbackHours: number): Promise<NewsHeadline[]> {
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - lookbackHours * 36e5).toISOString().slice(0, 10);
    const res = await fetch(`https://finnhub.io/api/v1/company-news?symbol=${symbol}&from=${from}&to=${to}&token=${this.apiKey}`);
    if (!res.ok) throw new Error(`Finnhub news: HTTP ${res.status}`);
    const items = await res.json() as { headline: string; source: string; url: string; datetime: number }[];
    return items.slice(0, 10).map((i) => ({
      headline: i.headline, source: i.source, url: i.url,
      publishedAt: new Date(i.datetime * 1000).toISOString(),
    }));
  }
}

// Stubs — clear interfaces, documented API entry points
export class BenzingaNewsProvider implements NewsProvider {
  readonly name = "benzinga";
  constructor(_key: string) {}
  getHeadlines(): Promise<NewsHeadline[]> { throw new Error("Benzinga adapter not implemented. https://www.benzinga.com/apis/"); }
}
export class FMPNewsProvider implements NewsProvider {
  readonly name = "fmp";
  constructor(_key: string) {}
  getHeadlines(): Promise<NewsHeadline[]> { throw new Error("FMP news adapter not implemented. https://site.financialmodelingprep.com/developer/docs"); }
}

export function makeNewsProvider(provider: string, apiKey?: string): NewsProvider {
  switch (provider) {
    case "finnhub": return apiKey ? new FinnhubNewsProvider(apiKey) : new MockNewsProvider();
    case "mock": default: return new MockNewsProvider();
  }
}
