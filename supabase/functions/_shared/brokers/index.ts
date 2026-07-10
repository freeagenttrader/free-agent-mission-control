import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { BrokerAdapter, BrokerId } from "../types.ts";
import { MockBrokerAdapter, PaperTradingAdapter } from "./paper.ts";
import { AlpacaAdapter } from "./alpaca.ts";
import { NinjaTraderBridgeAdapter } from "./nt8.ts";
import {
  CryptoExchangeAdapter, InteractiveBrokersAdapter, RobinhoodAdapter,
  TradeStationAdapter, TradovateAdapter,
} from "./stubs.ts";

export interface AdapterContext {
  db: SupabaseClient;
  connectionId?: string;
  userId?: string;
  referencePrice?: number;
}

export function makeBrokerAdapter(broker: BrokerId, ctx: AdapterContext): BrokerAdapter {
  switch (broker) {
    case "paper": return new PaperTradingAdapter(ctx.referencePrice);
    case "mock": return new MockBrokerAdapter(ctx.referencePrice);
    case "alpaca": return new AlpacaAdapter();
    case "ninjatrader":
      if (!ctx.connectionId || !ctx.userId) throw new Error("NT8 bridge requires connectionId + userId");
      return new NinjaTraderBridgeAdapter(ctx.db, ctx.connectionId, ctx.userId);
    case "tradestation": return TradeStationAdapter;
    case "tradovate": return TradovateAdapter;
    case "ibkr": return InteractiveBrokersAdapter;
    case "crypto_exchange": return CryptoExchangeAdapter;
    case "robinhood": return RobinhoodAdapter;
  }
}

export const BROKER_CATALOG: { id: BrokerId; name: string; assetClasses: string[]; implemented: boolean; note: string }[] = [
  { id: "paper", name: "Paper Trading (Mission Simulator)", assetClasses: ["futures", "stocks", "options", "crypto", "forex"], implemented: true, note: "Always available. Simulated fills with slippage." },
  { id: "alpaca", name: "Alpaca", assetClasses: ["stocks", "crypto"], implemented: true, note: "API keys from alpaca.markets. Paper + live endpoints." },
  { id: "ninjatrader", name: "NinjaTrader 8 (Bridge)", assetClasses: ["futures"], implemented: true, note: "Install the FreeAgentBridge add-on in NT8. Orders execute in YOUR NinjaTrader." },
  { id: "tradestation", name: "TradeStation", assetClasses: ["stocks", "options", "futures"], implemented: false, note: "Coming soon (Phase 2/3)." },
  { id: "tradovate", name: "Tradovate", assetClasses: ["futures"], implemented: false, note: "Coming soon." },
  { id: "ibkr", name: "Interactive Brokers", assetClasses: ["stocks", "options", "futures", "forex"], implemented: false, note: "Coming soon." },
  { id: "crypto_exchange", name: "Crypto Exchange", assetClasses: ["crypto"], implemented: false, note: "Coming soon." },
];
