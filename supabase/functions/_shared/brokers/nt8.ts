// NinjaTrader 8 Bridge adapter — WORKING integration path for futures.
// FAMC cannot reach a local NT8 install directly, so the model is a secure
// pull-bridge: approved orders are queued in `bridge_orders`; the FreeAgentBridge
// NT8 add-on (ninjatrader/FreeAgentBridge.cs) polls the nt8-bridge edge function
// with a per-connection bridge token, submits orders through the user's own
// NT8 account/ATM, and acks fills back. FAMC never holds NT8 credentials.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type {
  AssetClass, BrokerAccount, BrokerAdapter, BrokerCredentials, BrokerId,
  BrokerPosition, OrderIntent, OrderPreview, PlacedOrder, ValidationResult,
} from "../types.ts";

export class NinjaTraderBridgeAdapter implements BrokerAdapter {
  readonly id: BrokerId = "ninjatrader";
  readonly displayName = "NinjaTrader 8 (Bridge)";
  readonly implemented = true;

  constructor(
    private db: SupabaseClient,
    private connectionId: string,
    private userId: string,
  ) {}

  supportsAssetClass(ac: AssetClass) { return ac === "futures"; }
  supportsLive() { return true; } // execution happens in the user's own NT8

  async connect(_c: BrokerCredentials) {
    // Connection = bridge token exists & add-on has polled recently
    const { data } = await this.db.from("broker_connections")
      .select("last_checked_at").eq("id", this.connectionId).single();
    const fresh = data?.last_checked_at && Date.now() - new Date(data.last_checked_at).getTime() < 120_000;
    return fresh ? { ok: true } : { ok: false, error: "NT8 bridge has not polled in the last 2 minutes. Is the FreeAgentBridge add-on running?" };
  }
  async disconnect() {}
  async refreshAuth() { return { ok: true }; }
  async getAccounts(): Promise<BrokerAccount[]> {
    return [{ id: "NT8-LOCAL", nickname: "NinjaTrader (local)", currency: "USD" }];
  }
  async getBalances(): Promise<BrokerAccount | null> { return null; } // lives in NT8
  async getPositions(): Promise<BrokerPosition[]> { return []; }
  async getOpenOrders(): Promise<PlacedOrder[]> {
    const { data } = await this.db.from("bridge_orders")
      .select("order_id,status").eq("connection_id", this.connectionId).in("status", ["queued", "delivered"]);
    return (data ?? []).map((r) => ({ ok: true, brokerOrderId: r.order_id, status: "sent" as const }));
  }

  mapSymbol(symbol: string): string {
    // NT8 uses e.g. "NQ 12-25"; the add-on resolves front month locally.
    return symbol.toUpperCase();
  }

  validateOrder(o: OrderIntent): ValidationResult {
    const errors: string[] = [];
    if (o.assetClass !== "futures") errors.push("NT8 bridge handles futures only");
    if (!Number.isInteger(o.quantity) || o.quantity <= 0) errors.push("Contracts must be a positive integer");
    return { ok: errors.length === 0, errors };
  }

  async previewOrder(o: OrderIntent): Promise<OrderPreview> {
    const v = this.validateOrder(o);
    const conn = await this.connect({});
    return {
      ok: v.ok && conn.ok,
      mappedSymbol: this.mapSymbol(o.symbol),
      warnings: conn.ok ? [] : [conn.error ?? "Bridge offline"],
      errors: v.errors,
    };
  }

  async placeOrder(o: OrderIntent): Promise<PlacedOrder> {
    const v = this.validateOrder(o);
    if (!v.ok) return { ok: false, status: "rejected", error: v.errors.join("; ") };
    const { error } = await this.db.from("bridge_orders").insert({
      order_id: o.clientOrderId,
      connection_id: this.connectionId,
      user_id: this.userId,
      payload: {
        symbol: this.mapSymbol(o.symbol),
        side: o.side,
        quantity: o.quantity,
        orderType: o.orderType,
        limitPrice: o.limitPrice,
        stopPrice: o.stopPrice,
        targetPrice: o.targetPrice,
      },
      status: "queued",
    });
    if (error) return { ok: false, status: "failed", error: error.message };
    return { ok: true, brokerOrderId: o.clientOrderId, status: "sent" };
  }

  async cancelOrder(brokerOrderId: string) {
    await this.db.from("bridge_orders").update({ status: "expired" })
      .eq("order_id", brokerOrderId).eq("status", "queued");
    return { ok: true };
  }

  async getOrderStatus(brokerOrderId: string): Promise<PlacedOrder> {
    const { data } = await this.db.from("bridge_orders")
      .select("status,ack_detail").eq("order_id", brokerOrderId).single();
    const map: Record<string, PlacedOrder["status"]> = {
      queued: "sent", delivered: "sent", acked: "filled", rejected: "rejected", expired: "cancelled",
    };
    const ack = data?.ack_detail as { fillPrice?: number; qty?: number } | null;
    return {
      ok: true, brokerOrderId,
      status: map[data?.status ?? "queued"] ?? "sent",
      avgFillPrice: ack?.fillPrice, filledQty: ack?.qty,
    };
  }
}
