// Alpaca adapter — WORKING integration path.
// Paper: https://paper-api.alpaca.markets  ·  Live: https://api.alpaca.markets
// Credentials: { apiKeyId, apiSecretKey } (encrypted at rest, decrypted server-side only).
// Supports stocks + crypto. Bracket orders used when stop/target provided.
import type {
  AssetClass, BrokerAccount, BrokerAdapter, BrokerCredentials, BrokerId,
  BrokerPosition, OrderIntent, OrderPreview, PlacedOrder, ValidationResult, OrderStatus,
} from "../types.ts";

const STATUS_MAP: Record<string, OrderStatus> = {
  new: "accepted", accepted: "accepted", pending_new: "sent",
  filled: "filled", partially_filled: "partially_filled",
  canceled: "cancelled", expired: "cancelled", rejected: "rejected",
  done_for_day: "accepted", stopped: "filled", suspended: "failed",
};

export class AlpacaAdapter implements BrokerAdapter {
  readonly id: BrokerId = "alpaca";
  readonly displayName = "Alpaca";
  readonly implemented = true;
  private baseUrl = "https://paper-api.alpaca.markets";
  private keyId = "";
  private secret = "";

  supportsAssetClass(ac: AssetClass) { return ac === "stocks" || ac === "crypto"; }
  supportsLive() { return true; }

  async connect(creds: BrokerCredentials, env: "paper" | "live") {
    this.keyId = creds.apiKeyId ?? "";
    this.secret = creds.apiSecretKey ?? "";
    this.baseUrl = env === "live" ? "https://api.alpaca.markets" : "https://paper-api.alpaca.markets";
    if (!this.keyId || !this.secret) return { ok: false, error: "Missing Alpaca API key id or secret" };
    try {
      await this.req("GET", "/v2/account");
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `Alpaca connection failed: ${(e as Error).message}` };
    }
  }
  async disconnect() { this.keyId = ""; this.secret = ""; }
  async refreshAuth() { return { ok: true }; } // key auth — nothing to refresh

  private async req(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        "APCA-API-KEY-ID": this.keyId,
        "APCA-API-SECRET-KEY": this.secret,
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return res.status === 204 ? {} : await res.json();
  }

  async getAccounts(): Promise<BrokerAccount[]> {
    const a = await this.req("GET", "/v2/account");
    return [{
      id: String(a.account_number ?? a.id),
      nickname: "Alpaca",
      currency: String(a.currency ?? "USD"),
      buyingPower: Number(a.buying_power ?? 0),
      equity: Number(a.equity ?? 0),
    }];
  }
  async getBalances(_id: string) { return (await this.getAccounts())[0] ?? null; }
  async getPositions(): Promise<BrokerPosition[]> {
    const rows = await this.req("GET", "/v2/positions") as unknown as Record<string, unknown>[];
    return (rows as Record<string, unknown>[]).map((p) => ({
      symbol: String(p.symbol), qty: Number(p.qty), avgPrice: Number(p.avg_entry_price),
      unrealizedPnl: Number(p.unrealized_pl ?? 0),
    }));
  }
  async getOpenOrders(): Promise<PlacedOrder[]> {
    const rows = await this.req("GET", "/v2/orders?status=open") as unknown as Record<string, unknown>[];
    return (rows as Record<string, unknown>[]).map((o) => this.toPlaced(o));
  }

  mapSymbol(symbol: string, ac: AssetClass): string {
    if (ac === "crypto") return symbol.replace("/", ""); // BTC/USD → BTCUSD (v2 orders format)
    return symbol.toUpperCase();
  }

  validateOrder(o: OrderIntent): ValidationResult {
    const errors: string[] = [];
    if (!this.supportsAssetClass(o.assetClass)) errors.push(`Alpaca does not support ${o.assetClass} in this adapter`);
    if (!(o.quantity > 0)) errors.push("Quantity must be positive");
    if (o.assetClass === "stocks" && !Number.isInteger(o.quantity)) errors.push("Fractional shares not enabled in this adapter — use whole shares");
    if (o.orderType === "limit" && o.limitPrice === undefined) errors.push("limitPrice required for limit orders");
    return { ok: errors.length === 0, errors };
  }

  async previewOrder(o: OrderIntent): Promise<OrderPreview> {
    const v = this.validateOrder(o);
    const acct = (await this.getAccounts())[0];
    const est = (o.limitPrice ?? 0) * o.quantity;
    const warnings: string[] = [];
    if (acct?.buyingPower !== undefined && est > 0 && est > acct.buyingPower) warnings.push("Estimated cost exceeds buying power");
    return {
      ok: v.ok, mappedSymbol: this.mapSymbol(o.symbol, o.assetClass),
      estimatedCost: est || undefined, buyingPower: acct?.buyingPower,
      warnings, errors: v.errors,
    };
  }

  async placeOrder(o: OrderIntent): Promise<PlacedOrder> {
    const v = this.validateOrder(o);
    if (!v.ok) return { ok: false, status: "rejected", error: v.errors.join("; ") };
    const body: Record<string, unknown> = {
      symbol: this.mapSymbol(o.symbol, o.assetClass),
      qty: String(o.quantity),
      side: o.side.toLowerCase(),
      type: o.orderType === "stop_limit" ? "stop_limit" : o.orderType,
      time_in_force: o.timeInForce ?? (o.assetClass === "crypto" ? "gtc" : "day"),
      client_order_id: o.clientOrderId,
    };
    if (o.limitPrice !== undefined) body.limit_price = String(o.limitPrice);
    if (o.stopPrice !== undefined && o.targetPrice !== undefined && o.assetClass === "stocks") {
      body.order_class = "bracket";
      body.stop_loss = { stop_price: String(o.stopPrice) };
      body.take_profit = { limit_price: String(o.targetPrice) };
    }
    try {
      const r = await this.req("POST", "/v2/orders", body);
      return this.toPlaced(r);
    } catch (e) {
      return { ok: false, status: "failed", error: (e as Error).message };
    }
  }

  async cancelOrder(brokerOrderId: string) {
    try { await this.req("DELETE", `/v2/orders/${brokerOrderId}`); return { ok: true }; }
    catch { return { ok: false }; }
  }

  async getOrderStatus(brokerOrderId: string): Promise<PlacedOrder> {
    const r = await this.req("GET", `/v2/orders/${brokerOrderId}`);
    return this.toPlaced(r);
  }

  private toPlaced(r: Record<string, unknown>): PlacedOrder {
    return {
      ok: true,
      brokerOrderId: String(r.id),
      status: STATUS_MAP[String(r.status)] ?? "sent",
      filledQty: Number(r.filled_qty ?? 0),
      avgFillPrice: r.filled_avg_price ? Number(r.filled_avg_price) : undefined,
      raw: r,
    };
  }
}
