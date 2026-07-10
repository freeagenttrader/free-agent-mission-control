import type { EconomicCalendarProvider, EconomicEvent } from "../../types.ts";

export class MockEconomicProvider implements EconomicCalendarProvider {
  readonly name = "mock";
  async getEvents(): Promise<EconomicEvent[]> {
    return [
      { event: "FOMC Rate Decision", country: "US", impact: "high", eventTime: new Date(Date.now() + 25 * 60000).toISOString() },
      { event: "Initial Jobless Claims", country: "US", impact: "medium", eventTime: new Date(Date.now() + 6 * 36e5).toISOString() },
    ];
  }
}

export class FinnhubEconomicProvider implements EconomicCalendarProvider {
  readonly name = "finnhub";
  constructor(private apiKey: string) {}
  async getEvents(fromISO: string, toISO: string, minImpact?: "low" | "medium" | "high"): Promise<EconomicEvent[]> {
    const res = await fetch(`https://finnhub.io/api/v1/calendar/economic?from=${fromISO.slice(0, 10)}&to=${toISO.slice(0, 10)}&token=${this.apiKey}`);
    if (!res.ok) throw new Error(`Finnhub econ: HTTP ${res.status}`);
    const d = await res.json() as { economicCalendar?: { event: string; country: string; impact: string; time: string }[] };
    const rank = { low: 0, medium: 1, high: 2 } as Record<string, number>;
    const min = minImpact ? rank[minImpact] : 0;
    return (d.economicCalendar ?? [])
      .filter((e) => (rank[e.impact?.toLowerCase()] ?? 0) >= min)
      .map((e) => ({ event: e.event, country: e.country, impact: (e.impact?.toLowerCase() ?? "low") as EconomicEvent["impact"], eventTime: e.time }));
  }
}

export class TradingEconomicsProvider implements EconomicCalendarProvider {
  readonly name = "trading_economics";
  constructor(_key: string) {}
  getEvents(): Promise<EconomicEvent[]> { throw new Error("Trading Economics adapter not implemented. https://docs.tradingeconomics.com"); }
}
export class FMPEconomicProvider implements EconomicCalendarProvider {
  readonly name = "fmp";
  constructor(_key: string) {}
  getEvents(): Promise<EconomicEvent[]> { throw new Error("FMP economic calendar adapter not implemented."); }
}

export function makeEconomicProvider(provider: string, apiKey?: string): EconomicCalendarProvider {
  switch (provider) {
    case "finnhub": return apiKey ? new FinnhubEconomicProvider(apiKey) : new MockEconomicProvider();
    case "mock": default: return new MockEconomicProvider();
  }
}
