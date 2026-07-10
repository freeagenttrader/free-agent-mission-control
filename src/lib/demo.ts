"use client";
// Demo Mode — seeds realistic signals through the user's REAL webhook so they
// flow through the actual pipeline: validation, scoring, Luna, notifications.
// Perfect for marketing videos and testing without waiting on TradingView.

export const DEMO_SIGNALS: Record<string, unknown>[] = [
  {
    asset_class: "futures", symbol: "NQ", contract: "NQ", side: "BUY",
    strategy: "Demo Atlas ORB", entry: 22650.25, stop: 22620.25, target: 22710.25,
    quantity: 1, timeframe: "5m", session: "NY Open", alert_type: "entry",
  },
  {
    asset_class: "futures", symbol: "ES", contract: "ES", side: "SELL",
    strategy: "Demo Mean Reversion", entry: 6420.50, stop: 6428.50, target: 6404.50,
    quantity: 1, timeframe: "15m", session: "NY Open", alert_type: "entry",
  },
  {
    asset_class: "stocks", symbol: "AAPL", side: "BUY",
    strategy: "Demo Momentum Breakout", entry: 215.50, stop: 210.00, target: 226.50,
    quantity_type: "shares", quantity: 10, timeframe: "15m",
  },
  {
    asset_class: "options", underlying: "SPY", direction: "BULLISH",
    strategy: "Demo SPY Call Setup", strategy_type: "long_call",
    expiration_rule: "30-45 DTE", delta_min: 0.35, delta_max: 0.55,
    max_bid_ask_spread_percent: 10, entry_signal: "breakout", timeframe: "15m",
  },
  {
    asset_class: "crypto", symbol: "BTC/USD", side: "BUY",
    strategy: "Demo BTC Breakout", entry: 65000, stop: 63500, target: 69000,
    position_size_percent: 5,
  },
  {
    asset_class: "forex", symbol: "EUR/USD", side: "SELL",
    strategy: "Demo London Fade", entry: 1.0850, stop: 1.0890, target: 1.0770,
    lot_size: 0.1, session: "London",
  },
];

/** Fire one demo signal (index into DEMO_SIGNALS) through the real webhook. */
export async function sendDemoSignal(webhookUrl: string, index = 0): Promise<{ ok: boolean; error?: string }> {
  const tpl = DEMO_SIGNALS[index % DEMO_SIGNALS.length];
  // jitter the entry so the dedupe hash never collides on repeat sends
  const jittered = { ...tpl } as Record<string, unknown>;
  if (typeof jittered.entry === "number") jittered.entry = Number((jittered.entry as number) + Math.random() * 0.4);
  try {
    const res = await fetch(webhookUrl, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(jittered),
    });
    const j = await res.json();
    return res.ok ? { ok: true } : { ok: false, error: j.error ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Launch full demo mode: one signal per market, staggered so the pipeline
 *  processes each cleanly. Returns count sent. */
export async function launchDemoMode(webhookUrl: string, onProgress?: (sent: number, total: number) => void): Promise<number> {
  let sent = 0;
  for (let i = 0; i < DEMO_SIGNALS.length; i++) {
    const r = await sendDemoSignal(webhookUrl, i);
    if (r.ok) sent++;
    onProgress?.(sent, DEMO_SIGNALS.length);
    await new Promise((r2) => setTimeout(r2, 1200));
  }
  return sent;
}
