// Pipeline maintenance — invoked every minute by pg_cron (see 0002 migration).
// 1. Re-fire delayed signals whose delay has elapsed
// 2. Expire stale undecided signals
// 3. Auto-close open paper trades that hit stop or target
// 4. Poll broker status for in-flight live orders
// Service-role auth only. Each section is independent; one failure never
// blocks the others.
import { serviceClient, json } from "../_shared/db.ts";
import { decryptJson } from "../_shared/crypto.ts";
import { makeBrokerAdapter } from "../_shared/brokers/index.ts";
import { makeMarketDataProvider } from "../_shared/providers/marketData/index.ts";
import { cachedCall, TTL_SECONDS } from "../_shared/providers/cache.ts";
import { CONTRACT_SPECS } from "../_shared/engines/futures.ts";
import { notify } from "../_shared/notify.ts";
import type { BrokerId } from "../_shared/types.ts";

Deno.serve(async (req) => {
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.includes(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "___")) {
    return json({ error: "Forbidden" }, 403);
  }
  const db = serviceClient();
  const report: Record<string, number> = { refired: 0, expired: 0, paper_closed: 0, orders_polled: 0 };

  // ------------------------------------------------ 1. delayed signals -------
  try {
    const { data: delayed } = await db.from("signals").select("id")
      .eq("status", "delayed").lte("delayed_until", new Date().toISOString()).limit(20);
    for (const s of delayed ?? []) {
      await db.from("signals").update({ status: "received", delayed_until: null }).eq("id", s.id);
      await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/process-signal`, {
        method: "POST",
        headers: { authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`, "content-type": "application/json" },
        body: JSON.stringify({ signal_id: s.id }),
      }).catch(() => {});
      report.refired++;
    }
  } catch (e) { console.error("delayed re-fire:", (e as Error).message); }

  // ------------------------------------------------ 2. expiry sweep ----------
  try {
    const { data: expired } = await db.from("signals").update({ status: "expired" })
      .in("status", ["received", "normalized", "enriched", "scored", "awaiting_approval"])
      .lt("expires_at", new Date().toISOString())
      .select("id");
    report.expired = expired?.length ?? 0;
  } catch (e) { console.error("expiry sweep:", (e as Error).message); }

  // ------------------------------------------------ 3. paper auto-close ------
  try {
    const { data: open } = await db.from("paper_trades").select("*")
      .is("closed_at", null).not("stop_price", "is", null).limit(50);
    const mdName = Deno.env.get("MARKET_DATA_PROVIDER") ?? "mock";
    const md = makeMarketDataProvider(mdName, Deno.env.get(`${mdName.toUpperCase()}_API_KEY`));

    for (const t of open ?? []) {
      try {
        const quote = await cachedCall(db,
          { domain: "market_data", provider: md.name, method: "getQuote", args: [t.symbol], ttlSec: TTL_SECONDS.quote },
          () => md.getQuote(t.symbol, t.asset_class));
        if (!quote?.price) continue;

        const px = quote.price;
        const isBuy = t.side === "BUY";
        const stop = t.stop_price !== null ? Number(t.stop_price) : undefined;
        const target = t.target_price !== null ? Number(t.target_price) : undefined;
        let exit: number | undefined;
        if (stop !== undefined && (isBuy ? px <= stop : px >= stop)) exit = stop;
        else if (target !== undefined && (isBuy ? px >= target : px <= target)) exit = target;
        if (exit === undefined) continue;

        // $ multiplier: futures use tick math; others are price * qty
        const spec = t.asset_class === "futures" ? CONTRACT_SPECS[t.symbol] : undefined;
        const perUnit = (exit - Number(t.fill_price)) * (isBuy ? 1 : -1);
        const pnl = spec
          ? (perUnit / spec.tickSize) * spec.tickValue * Number(t.quantity)
          : perUnit * Number(t.quantity);

        await db.from("paper_trades").update({
          closed_at: new Date().toISOString(), exit_price: exit, pnl: Number(pnl.toFixed(2)),
        }).eq("id", t.id);
        await notify(db, {
          userId: t.user_id, type: "trade_filled",
          severity: pnl >= 0 ? "info" : "warning",
          title: `Paper ${pnl >= 0 ? "target hit" : "stopped out"}: ${t.symbol} ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(0)}`,
          signalId: t.signal_id,
        });
        report.paper_closed++;
      } catch { /* per-trade best effort */ }
    }
  } catch (e) { console.error("paper auto-close:", (e as Error).message); }

  // ------------------------------------------------ 4. live order polling ----
  try {
    const { data: inflight } = await db.from("live_orders").select("*")
      .in("status", ["sent", "accepted", "partially_filled"])
      .not("broker_order_id", "is", null)
      .neq("broker", "ninjatrader") // NT8 acks push status; no polling needed
      .limit(25);

    for (const o of inflight ?? []) {
      try {
        const { data: conn } = await db.from("broker_connections").select("*").eq("id", o.connection_id).single();
        if (!conn) continue;
        const adapter = makeBrokerAdapter(conn.broker as BrokerId, { db, connectionId: conn.id, userId: o.user_id });
        const { data: tokenRow } = await db.from("broker_tokens_encrypted").select("ciphertext").eq("connection_id", conn.id).maybeSingle();
        const creds = tokenRow ? await decryptJson<Record<string, string>>(tokenRow.ciphertext) : {};
        const connected = await adapter.connect(creds, conn.environment as "paper" | "live");
        if (!connected.ok) continue;

        const status = await adapter.getOrderStatus(o.broker_order_id);
        report.orders_polled++;
        if (status.status === o.status && (status.filledQty ?? 0) === Number(o.filled_qty)) continue;

        await db.from("live_orders").update({
          status: status.status,
          filled_qty: status.filledQty ?? o.filled_qty,
          avg_fill_price: status.avgFillPrice ?? o.avg_fill_price,
        }).eq("id", o.id);
        await db.from("order_events").insert({
          order_id: o.id, user_id: o.user_id, event: "poll_update",
          detail: { status: status.status, filledQty: status.filledQty, avgFillPrice: status.avgFillPrice },
        });
        if (["filled", "rejected", "cancelled", "failed"].includes(status.status)) {
          await notify(db, {
            userId: o.user_id,
            type: status.status === "filled" ? "trade_filled" : "trade_rejected",
            severity: status.status === "filled" ? "info" : "critical",
            title: status.status === "filled"
              ? `Filled: ${o.symbol} ${o.side} x${status.filledQty} @ ${status.avgFillPrice}`
              : `Order ${status.status}: ${o.symbol} ${o.side}`,
            signalId: o.signal_id,
          });
        }
      } catch { /* per-order best effort */ }
    }
  } catch (e) { console.error("order polling:", (e as Error).message); }

  return json({ ok: true, ...report });
});
