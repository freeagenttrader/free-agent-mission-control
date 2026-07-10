// Internal paper-trading simulator + deterministic mock broker for tests.
import type {
  AssetClass, BrokerAccount, BrokerAdapter, BrokerCredentials, BrokerId,
  BrokerPosition, OrderIntent, OrderPreview, PlacedOrder, ValidationResult,
} from "../types.ts";

function baseValidate(o: OrderIntent): ValidationResult {
  const errors: string[] = [];
  if (!o.symbol) errors.push("Missing symbol");
  if (!["BUY", "SELL"].includes(o.side)) errors.push("Invalid side");
  if (!(o.quantity > 0)) errors.push("Quantity must be positive");
  if (o.orderType === "limit" && o.limitPrice === undefined) errors.push("Limit order requires limitPrice");
  return { ok: errors.length === 0, errors };
}

export class PaperTradingAdapter implements BrokerAdapter {
  readonly id: BrokerId = "paper";
  readonly displayName = "Paper Trading (Mission Simulator)";
  readonly implemented = true;
  /** referencePrice: signal entry or live quote; slippageTicks simulates real fills */
  constructor(private referencePrice?: number, private slippagePct = 0.0002) {}

  supportsAssetClass(_ac: AssetClass) { return true; }
  supportsLive() { return false; }
  async connect(_c: BrokerCredentials) { return { ok: true }; }
  async disconnect() {}
  async refreshAuth() { return { ok: true }; }
  async getAccounts(): Promise<BrokerAccount[]> {
    return [{ id: "PAPER-001", nickname: "Paper Account", currency: "USD", buyingPower: 100_000, equity: 100_000 }];
  }
  async getBalances(id: string) { return (await this.getAccounts()).find((a) => a.id === id) ?? null; }
  async getPositions(): Promise<BrokerPosition[]> { return []; }
  async getOpenOrders(): Promise<PlacedOrder[]> { return []; }
  mapSymbol(symbol: string) { return symbol; }
  validateOrder(o: OrderIntent) { return baseValidate(o); }

  async previewOrder(o: OrderIntent): Promise<OrderPreview> {
    const v = this.validateOrder(o);
    const px = o.limitPrice ?? this.referencePrice ?? 0;
    return {
      ok: v.ok, mappedSymbol: o.symbol,
      estimatedCost: px * o.quantity,
      warnings: px === 0 ? ["No reference price — fill will use limit or 0"] : [],
      errors: v.errors,
    };
  }

  async placeOrder(o: OrderIntent): Promise<PlacedOrder> {
    const v = this.validateOrder(o);
    if (!v.ok) return { ok: false, status: "rejected", error: v.errors.join("; ") };
    const px = o.limitPrice ?? this.referencePrice ?? 0;
    const slip = px * this.slippagePct * (o.side === "BUY" ? 1 : -1);
    return {
      ok: true,
      brokerOrderId: `paper-${o.clientOrderId}`,
      status: "paper_filled",
      filledQty: o.quantity,
      avgFillPrice: Number((px + slip).toFixed(6)),
    };
  }

  async cancelOrder() { return { ok: true }; }
  async getOrderStatus(id: string): Promise<PlacedOrder> {
    return { ok: true, brokerOrderId: id, status: "paper_filled" };
  }
}

/** Deterministic mock broker for the adapter contract test-suite. */
export class MockBrokerAdapter extends PaperTradingAdapter {
  override readonly id: BrokerId = "mock" as BrokerId;
  override readonly displayName = "Mock Broker (dev)";
  override supportsLive() { return true; } // pretends, for gauntlet tests
  override async placeOrder(o: OrderIntent): Promise<PlacedOrder> {
    if (o.symbol === "FAIL") return { ok: false, status: "failed", error: "Mock forced failure" };
    if (o.symbol === "REJECT") return { ok: false, status: "rejected", error: "Mock broker rejection" };
    const r = await super.placeOrder(o);
    return { ...r, status: r.ok ? "filled" : r.status, brokerOrderId: `mock-${o.clientOrderId}` };
  }
}
