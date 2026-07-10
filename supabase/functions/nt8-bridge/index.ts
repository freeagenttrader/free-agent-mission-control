// NT8 bridge endpoint. The FreeAgentBridge add-on authenticates with its
// per-connection bridge token (never a Supabase key).
//   GET  /nt8-bridge?op=poll     → next queued order(s) for this connection
//   POST /nt8-bridge  {op:"ack", order_id, ok, fillPrice?, qty?, message?}
//   POST /nt8-bridge  {op:"heartbeat"}
import { serviceClient, json } from "../_shared/db.ts";
import { notify } from "../_shared/notify.ts";

async function resolveConnection(db: ReturnType<typeof serviceClient>, req: Request) {
  const token = req.headers.get("x-bridge-token") ?? "";
  if (!token) return null;
  const { data } = await db.from("broker_connections")
    .select("id,user_id,broker").eq("bridge_token", token).eq("broker", "ninjatrader").maybeSingle();
  return data ?? null;
}

Deno.serve(async (req) => {
  const db = serviceClient();
  const conn = await resolveConnection(db, req);
  if (!conn) return json({ error: "Invalid bridge token" }, 401);

  // heartbeat on every request
  await db.from("broker_connections").update({
    status: "connected", last_checked_at: new Date().toISOString(),
  }).eq("id", conn.id);

  if (req.method === "GET") {
    const { data: orders } = await db.from("bridge_orders")
      .select("id,order_id,payload").eq("connection_id", conn.id).eq("status", "queued")
      .order("created_at").limit(5);
    if (orders?.length) {
      await db.from("bridge_orders").update({ status: "delivered", delivered_at: new Date().toISOString() })
        .in("id", orders.map((o) => o.id));
      for (const o of orders) {
        await db.from("order_events").insert({ order_id: o.order_id, user_id: conn.user_id, event: "bridge_delivered" });
      }
    }
    return json({ orders: orders ?? [] });
  }

  if (req.method === "POST") {
    const body = await req.json();
    if (body.op === "heartbeat") return json({ ok: true });

    if (body.op === "ack") {
      const { data: bridgeRow } = await db.from("bridge_orders")
        .select("id,order_id").eq("connection_id", conn.id).eq("order_id", body.order_id).maybeSingle();
      if (!bridgeRow) return json({ error: "Order not found for this connection" }, 404);

      const ok = !!body.ok;
      await db.from("bridge_orders").update({
        status: ok ? "acked" : "rejected",
        acked_at: new Date().toISOString(),
        ack_detail: { fillPrice: body.fillPrice, qty: body.qty, message: body.message },
      }).eq("id", bridgeRow.id);

      await db.from("live_orders").update({
        status: ok ? "filled" : "rejected",
        filled_qty: ok ? (body.qty ?? 0) : 0,
        avg_fill_price: ok ? (body.fillPrice ?? null) : null,
      }).eq("id", bridgeRow.order_id);

      await db.from("order_events").insert({
        order_id: bridgeRow.order_id, user_id: conn.user_id,
        event: "bridge_ack", detail: { ok, fillPrice: body.fillPrice, qty: body.qty, message: body.message },
      });

      const { data: order } = await db.from("live_orders").select("symbol,side,signal_id").eq("id", bridgeRow.order_id).single();
      await notify(db, {
        userId: conn.user_id,
        type: ok ? "trade_filled" : "trade_rejected",
        severity: ok ? "info" : "critical",
        title: ok
          ? `NT8 filled: ${order?.symbol} ${order?.side} @ ${body.fillPrice}`
          : `NT8 rejected: ${order?.symbol} — ${body.message ?? "no detail"}`,
        signalId: order?.signal_id,
      });
      return json({ ok: true });
    }
    return json({ error: "Unknown op" }, 400);
  }

  return json({ error: "Method not allowed" }, 405);
});
