// Typed broker stubs — full BrokerAdapter interface, clear NotImplementedError
// with API documentation pointers so each can be implemented without touching
// the rest of the system.
import type {
  AssetClass, BrokerAdapter, BrokerCredentials, BrokerId, OrderIntent, ValidationResult,
} from "../types.ts";
import { NotImplementedError } from "../types.ts";

function makeStub(id: BrokerId, displayName: string, assetClasses: AssetClass[], note: string): BrokerAdapter {
  const nope = () => { throw new NotImplementedError(displayName, note); };
  return {
    id, displayName, implemented: false,
    supportsAssetClass: (ac: AssetClass) => assetClasses.includes(ac),
    supportsLive: () => false,
    connect: async (_c: BrokerCredentials) => ({ ok: false, error: `${displayName} adapter not implemented. ${note}` }),
    disconnect: async () => {},
    refreshAuth: async () => ({ ok: false, error: "not implemented" }),
    getAccounts: nope, getBalances: nope, getPositions: nope, getOpenOrders: nope,
    mapSymbol: (s: string) => s,
    validateOrder: (_o: OrderIntent): ValidationResult => ({ ok: false, errors: [`${displayName} not implemented`] }),
    previewOrder: nope, placeOrder: nope, cancelOrder: nope, getOrderStatus: nope,
  } as BrokerAdapter;
}

export const TradeStationAdapter = makeStub(
  "tradestation", "TradeStation", ["stocks", "options", "futures"],
  "OAuth2 + REST. Docs: https://api.tradestation.com/docs. Implement connect() with authorization-code flow, refreshAuth() with refresh tokens.",
);

export const TradovateAdapter = makeStub(
  "tradovate", "Tradovate", ["futures"],
  "REST + WebSocket. Docs: https://api.tradovate.com. Requires funded account for API access tokens.",
);

export const InteractiveBrokersAdapter = makeStub(
  "ibkr", "Interactive Brokers", ["stocks", "options", "futures", "forex"],
  "Client Portal Web API (https://www.interactivebrokers.com/api/doc.html) or ib-gateway. Session keep-alive required.",
);

export const CryptoExchangeAdapter = makeStub(
  "crypto_exchange", "Crypto Exchange", ["crypto"],
  "Implement per-exchange (Coinbase Advanced Trade, Kraken, Binance.US) behind this single adapter using a ccxt-style symbol map.",
);

// Robinhood: no broadly available official trading API for third parties as of
// this build. Stub is feature-flagged OFF until an official program is viable.
export const RobinhoodAdapter = makeStub(
  "robinhood", "Robinhood (feature-flagged)", ["stocks", "options", "crypto"],
  "Blocked pending official public API support. Do NOT implement with unofficial/reverse-engineered endpoints.",
);
