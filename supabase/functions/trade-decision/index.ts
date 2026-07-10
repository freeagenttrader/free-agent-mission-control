// POST /functions/v1/trade-decision   (user JWT required)
// Body: { signal_id, decision: approve_live|paper|reject|delay, params? }
// Also handles: { action: "broker_connect" | "broker_test" | "provider_key_save", ... }
// Live path runs the full server-side safety gauntlet — client state is never trusted.
import { serviceClient, userClient, json, handleOptions, audit, rateLimit } from "../_shared/db.ts";
import { encryptJson, decryptJson } from "../_shared/crypto.ts";
import { makeBrokerAdapter } from "../_shared/brokers/index.ts";
import { notify } from "../_shared/notify.ts";
import type { BrokerId, DecisionType, NormalizedSignal, OrderIntent } from "../_shared/types.ts";

Deno.serve(async (req) => {
  const opt = handleOptions(req); if (opt) return opt;
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const authHeader = req.headers.get("authorization") ?? "";
  const uc = userClient(authHeader);
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  const db = serviceClient();
  const body = await req.json();

  const okRate = await rateLimit(db, "decision", user.id, 60);
  if (!okRate) return json({ error: "Too many requests" }, 429);

  // ------------------------------------------------ broker connection ops ----
  if (body.action === "broker_connect") return brokerConnect(db, user.id, body);
  if (body.action === "broker_test") return brokerTest(db, user.id, body);
  if (body.action === "provider_key_save") return providerKeySave(db, user.id, body);
  if (body.action === "provider_key_delete") return providerKeyDelete(db, user.id, body);
  if (body.action === "provider_key_list") {
    const { data } = await db.from("provider_keys_encrypted").select("domain,provider,created_at").eq("user_id", user.id);
    return json({ keys: data ?? [] }); // metadata only — ciphertext never leaves the server
  }
  if (body.action === "test_notification") {
    await notify(db, {
      userId: user.id, type: "system", severity: "info",
      title: "Test notification — Mission Control",
      body: "If you can read this, your notification pipeline works. Signals will look just like this.",
    });
    return json({ ok: true });
  }
  if (body.action === "rotate_webhook") return rotateWebhook(db, user.id);

  // -------------------------------------------------------- trade decision ---
  const decision = body.decision as DecisionType;
  const signalId = body.signal_id as string;
  if (!signalId || !["approve_live", "paper", "reject", "delay"].includes(decision)) {
    return json({ error: "signal_id and valid decision required" }, 400);
  }

  const { data: sig } = await db.from("signals").select("*").eq("id", signalId).eq("user_id", user.id).single();
  if (!sig) return json({ error: "Signal not found" }, 404);
  if (!["awaiting_approval", "scored", "delayed"].includes(sig.status)) {
    return json({ error: `Signal is ${sig.status} — no decision possible` }, 409);
  }
  if (sig.expires_at && new Date(sig.expires_at) < new Date()) {
    await db.from("signals").update({ status: "expired" }).eq("id", signalId);
    return json({ error: "Signal expired" }, 409);
  }

  await db.from("trade_decisions").insert({
    signal_id: signalId, user_id: user.id, decision, params: body.params ?? {},
    client_info: { ua: req.headers.get("user-agent")?.slice(0, 200) },
  });
  await audit(db, { user_id: user.id, actor: "user", action: `decision_${decision}`, entity: "signals", entity_id: signalId, detail: body.params });

  const normalized = sig.normalized as NormalizedSignal;

  if (decision === "reject") {
    await db.from("signals").update({ status: "rejected" }).eq("id", signalId);
    return json({ status: "rejected" });
  }

  if (decision === "delay") {
    const minutes = Math.min(Math.max(Number(body.params?.minutes ?? 15), 1), 120);
    await db.from("signals").update({ status: "delayed", delayed_until: new Date(Date.now() + minutes * 60000).toISOString() }).eq("id", signalId);
    return json({ status: "delayed", minutes });
  }

  if (decision === "paper") {
    const adapter = makeBrokerAdapter("paper", { db, referencePrice: normalized.entry });
    const intent = buildIntent(signalId, normalized, body.params);
    const placed = await adapter.placeOrder(intent);
    if (!placed.ok) return json({ error: placed.error ?? "Paper fill failed" }, 422);
    await db.from("paper_trades").insert({
      signal_id: signalId, user_id: user.id, asset_class: normalized.assetClass,
      symbol: normalized.symbol, side: normalized.side, quantity: intent.quantity,
      entry_price: normalized.entry ?? placed.avgFillPrice ?? 0,
      stop_price: normalized.stop ?? null, target_price: normalized.target ?? null,
      fill_price: placed.avgFillPrice ?? normalized.entry ?? 0,
      slippage: (placed.avgFillPrice ?? 0) - (normalized.entry ?? placed.avgFillPrice ?? 0),
    });
    await db.from("signals").update({ status: "paper_routed" }).eq("id", signalId);
    await notify(db, { userId: user.id, type: "trade_filled", title: `Paper filled: ${normalized.symbol} ${normalized.side} @ ${placed.avgFillPrice}`, signalId });
    return json({ status: "paper_filled", fill_price: placed.avgFillPrice });
  }

  // ============================ LIVE EXECUTION GAUNTLET =======================
  const errs: string[] = [];
  const { data: profile } = await db.from("profiles")
    .select("status,live_trading_enabled,enabled_asset_classes,terms_accepted_at,risk_disclosure_accepted_at,plan_id").eq("id", user.id).single();
  const { data: plan } = await db.from("plans").select("allow_live_trading").eq("id", profile?.plan_id ?? "recruit").single();

  if (profile?.status !== "approved") errs.push("Account not approved");
  if (!profile?.terms_accepted_at || !profile?.risk_disclosure_accepted_at) errs.push("Terms/risk disclosure not acknowledged");
  if (!plan?.allow_live_trading) errs.push("Plan does not include live trading");
  if (!profile?.live_trading_enabled) errs.push("Live trading not enabled for this account");
  if (!(profile?.enabled_asset_classes ?? []).includes(normalized.assetClass)) errs.push(`Asset class ${normalized.assetClass} not enabled for live trading`);

  // kill switches
  const { data: kills } = await db.from("kill_switches").select("scope,broker,strategy_id,asset_class").eq("active", true).or(`user_id.eq.${user.id},scope.eq.global`);
  if ((kills ?? []).some((k) => k.asset_class && k.asset_class === normalized.assetClass)) errs.push(`Kill switch active for ${normalized.assetClass}`);
  if ((kills ?? []).some((k) => k.scope === "global")) errs.push("Global kill switch active");
  if ((kills ?? []).some((k) => k.scope === "user")) errs.push("Your kill switch is active");
  if ((kills ?? []).some((k) => k.scope === "strategy" && k.strategy_id === sig.strategy_id)) errs.push("Strategy kill switch active");

  // fresh score must not be blocked
  const { data: scoreRow } = await db.from("trade_scores").select("blocked,block_reasons,score").eq("signal_id", signalId).single();
  if (scoreRow?.blocked) errs.push(`Signal blocked by rules: ${(scoreRow.block_reasons ?? []).join(", ")}`);

  // second confirmation
  const { data: rules } = await db.from("risk_rules").select("require_second_confirmation,approval_only").eq("user_id", user.id).single();
  if (rules?.approval_only) errs.push("Risk settings are approval-only — enable live execution in Risk Settings first");
  if (rules?.require_second_confirmation && body.params?.confirmation !== "CONFIRM") {
    errs.push("Second confirmation required: resend with params.confirmation = 'CONFIRM'");
  }

  // broker connection
  const connectionId = body.params?.connection_id as string | undefined;
  const { data: conn } = connectionId
    ? await db.from("broker_connections").select("*").eq("id", connectionId).eq("user_id", user.id).single()
    : await db.from("broker_connections").select("*").eq("user_id", user.id).contains("default_for_asset_classes", [normalized.assetClass]).eq("status", "connected").limit(1).maybeSingle();
  if (!conn) errs.push("No connected broker for this asset class");

  if ((kills ?? []).some((k) => k.scope === "broker" && k.broker === conn?.broker)) errs.push("Broker kill switch active");

  if (errs.length) {
    await audit(db, { user_id: user.id, actor: "system", action: "live_order_blocked", entity: "signals", entity_id: signalId, detail: { errors: errs } });
    return json({ error: "Live execution blocked", reasons: errs }, 403);
  }

  // adapter + credentials
  const adapter = makeBrokerAdapter(conn!.broker as BrokerId, { db, connectionId: conn!.id, userId: user.id, referencePrice: normalized.entry });
  if (!adapter.supportsAssetClass(normalized.assetClass)) {
    return json({ error: `${adapter.displayName} does not support ${normalized.assetClass}` }, 403);
  }
  const { data: tokenRow } = await db.from("broker_tokens_encrypted").select("ciphertext").eq("connection_id", conn!.id).maybeSingle();
  const creds = tokenRow ? await decryptJson<Record<string, string>>(tokenRow.ciphertext) : {};
  const connected = await adapter.connect(creds, conn!.environment as "paper" | "live");
  if (!connected.ok) {
    await notify(db, { userId: user.id, type: "broker_disconnected", severity: "critical", title: `Broker connection failed: ${adapter.displayName}`, body: connected.error });
    return json({ error: connected.error ?? "Broker connection failed" }, 502);
  }

  // create order row (unique partial index enforces one active order per signal)
  const intent = buildIntent(signalId, normalized, body.params);
  const { data: order, error: orderErr } = await db.from("live_orders").insert({
    id: intent.clientOrderId, signal_id: signalId, user_id: user.id,
    connection_id: conn!.id, broker: conn!.broker, asset_class: normalized.assetClass,
    symbol: adapter.mapSymbol(normalized.symbol, normalized.assetClass), side: normalized.side,
    quantity: intent.quantity, order_type: intent.orderType,
    limit_price: intent.limitPrice ?? null, stop_price: intent.stopPrice ?? null, target_price: intent.targetPrice ?? null,
    status: "approved",
  }).select("id").single();
  if (orderErr) {
    if (orderErr.code === "23505") return json({ error: "An active order already exists for this signal" }, 409);
    return json({ error: "Order creation failed" }, 500);
  }
  const logEvent = (event: string, detail?: unknown) =>
    db.from("order_events").insert({ order_id: order!.id, user_id: user.id, event, detail: detail ?? null });

  // validate + preview + place
  const v = adapter.validateOrder(intent);
  await logEvent("validated", v);
  if (!v.ok) {
    await db.from("live_orders").update({ status: "rejected" }).eq("id", order!.id);
    return json({ error: "Order validation failed", reasons: v.errors }, 422);
  }
  const preview = await adapter.previewOrder(intent);
  await logEvent("previewed", preview);
  await db.from("live_orders").update({ preview }).eq("id", order!.id);
  if (!preview.ok) {
    await db.from("live_orders").update({ status: "rejected" }).eq("id", order!.id);
    return json({ error: "Order preview failed", reasons: preview.errors }, 422);
  }

  await audit(db, { user_id: user.id, actor: "user", action: "live_order_send", entity: "live_orders", entity_id: order!.id, detail: { symbol: intent.symbol, qty: intent.quantity, broker: conn!.broker, env: conn!.environment } });
  await db.from("live_orders").update({ status: "sent" }).eq("id", order!.id);
  await logEvent("sent");

  const placed = await adapter.placeOrder(intent);
  await logEvent(placed.ok ? "accepted" : "error", placed);
  await db.from("live_orders").update({
    status: placed.status, broker_order_id: placed.brokerOrderId ?? null,
    filled_qty: placed.filledQty ?? 0, avg_fill_price: placed.avgFillPrice ?? null,
    last_broker_payload: placed.raw ?? null,
  }).eq("id", order!.id);
  await db.from("signals").update({ status: placed.ok ? "live_routed" : "failed" }).eq("id", signalId);

  await notify(db, {
    userId: user.id,
    type: placed.ok ? "trade_sent" : "trade_rejected",
    severity: placed.ok ? "info" : "critical",
    title: placed.ok
      ? `Live order ${placed.status}: ${normalized.symbol} ${normalized.side} x${intent.quantity}`
      : `Live order failed: ${normalized.symbol} — ${placed.error}`,
    signalId,
  });
  await audit(db, { user_id: user.id, actor: "broker", action: `live_order_${placed.status}`, entity: "live_orders", entity_id: order!.id, detail: { brokerOrderId: placed.brokerOrderId } });

  return json({ status: placed.status, order_id: order!.id, broker_order_id: placed.brokerOrderId, error: placed.error }, placed.ok ? 200 : 502);
});

// ---------------------------------------------------------------- helpers ---
function buildIntent(signalId: string, n: NormalizedSignal, params?: Record<string, unknown>): OrderIntent {
  return {
    assetClass: n.assetClass,
    symbol: n.symbol,
    side: n.side,
    quantity: Number(params?.quantity ?? n.quantity),
    orderType: (params?.order_type as OrderIntent["orderType"]) ?? "market",
    limitPrice: params?.limit_price !== undefined ? Number(params.limit_price) : n.entry,
    stopPrice: n.stop,
    targetPrice: n.target,
    clientOrderId: crypto.randomUUID(),
  };
}

async function brokerConnect(db: ReturnType<typeof serviceClient>, userId: string, body: Record<string, unknown>) {
  const broker = body.broker as BrokerId;
  const environment = (body.environment as string) === "live" ? "live" : "paper";
  const credentials = (body.credentials ?? {}) as Record<string, string>;

  const { data: conn, error } = await db.from("broker_connections").upsert({
    user_id: userId, broker, environment, label: (body.label as string) ?? null,
    default_for_asset_classes: body.asset_classes ?? [],
    bridge_token: broker === "ninjatrader" ? crypto.randomUUID() : null,
    status: "disconnected",
  }, { onConflict: "user_id,broker,environment" }).select("*").single();
  if (error) return json({ error: error.message }, 400);

  if (Object.keys(credentials).length) {
    await db.from("broker_tokens_encrypted").upsert({
      connection_id: conn.id, user_id: userId, ciphertext: await encryptJson(credentials),
    }, { onConflict: "connection_id" });
  }

  const adapter = makeBrokerAdapter(broker, { db, connectionId: conn.id, userId });
  const result = await adapter.connect(credentials, environment as "paper" | "live");
  await db.from("broker_connections").update({
    status: result.ok ? "connected" : "error",
    last_checked_at: new Date().toISOString(),
    last_error: result.ok ? null : result.error,
  }).eq("id", conn.id);

  if (result.ok && adapter.implemented && broker !== "ninjatrader") {
    try {
      const accounts = await adapter.getAccounts();
      for (const a of accounts) {
        await db.from("broker_accounts").upsert({
          connection_id: conn.id, user_id: userId, broker_account_id: a.id,
          nickname: a.nickname ?? null, currency: a.currency, buying_power: a.buyingPower ?? null,
          equity: a.equity ?? null, synced_at: new Date().toISOString(),
        }, { onConflict: "connection_id,broker_account_id" });
      }
    } catch { /* account sync is best effort */ }
  }

  await audit(db, { user_id: userId, actor: "user", action: "broker_connect", entity: "broker_connections", entity_id: conn.id, detail: { broker, environment, ok: result.ok } });
  return json({ ok: result.ok, error: result.error, connection_id: conn.id, bridge_token: conn.bridge_token ?? undefined });
}

async function brokerTest(db: ReturnType<typeof serviceClient>, userId: string, body: Record<string, unknown>) {
  const { data: conn } = await db.from("broker_connections").select("*").eq("id", body.connection_id).eq("user_id", userId).single();
  if (!conn) return json({ error: "Connection not found" }, 404);
  const { data: tokenRow } = await db.from("broker_tokens_encrypted").select("ciphertext").eq("connection_id", conn.id).maybeSingle();
  const creds = tokenRow ? await decryptJson<Record<string, string>>(tokenRow.ciphertext) : {};
  const adapter = makeBrokerAdapter(conn.broker as BrokerId, { db, connectionId: conn.id, userId });
  const result = await adapter.connect(creds, conn.environment as "paper" | "live");
  await db.from("broker_connections").update({
    status: result.ok ? "connected" : "error",
    last_checked_at: new Date().toISOString(),
    last_error: result.ok ? null : result.error,
  }).eq("id", conn.id);
  return json({ ok: result.ok, error: result.error });
}

async function providerKeySave(db: ReturnType<typeof serviceClient>, userId: string, body: Record<string, unknown>) {
  const { domain, provider, api_key } = body as { domain: string; provider: string; api_key: string };
  if (!domain || !provider || !api_key) return json({ error: "domain, provider, api_key required" }, 400);
  await db.from("provider_keys_encrypted").upsert({
    user_id: userId, domain, provider, ciphertext: await encryptJson({ apiKey: api_key }),
  }, { onConflict: "user_id,domain,provider" });
  await audit(db, { user_id: userId, actor: "user", action: "provider_key_saved", detail: { domain, provider } });
  return json({ ok: true });
}

async function providerKeyDelete(db: ReturnType<typeof serviceClient>, userId: string, body: Record<string, unknown>) {
  const { domain, provider } = body as { domain: string; provider: string };
  if (!domain || !provider) return json({ error: "domain, provider required" }, 400);
  await db.from("provider_keys_encrypted").delete().eq("user_id", userId).eq("domain", domain).eq("provider", provider);
  await audit(db, { user_id: userId, actor: "user", action: "provider_key_deleted", detail: { domain, provider } });
  return json({ ok: true });
}

/** Security: rotate the user's TradingView webhook secret. Old URL stops working immediately. */
async function rotateWebhook(db: ReturnType<typeof serviceClient>, userId: string) {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let secret = btoa(String.fromCharCode(...bytes)).replace(/\//g, "_").replace(/\+/g, "-").replace(/=+$/, "");
  const { error } = await db.from("tradingview_webhooks")
    .update({ secret, rotated_at: new Date().toISOString() })
    .eq("user_id", userId);
  if (error) return json({ error: "Rotation failed" }, 500);
  await audit(db, { user_id: userId, actor: "user", action: "webhook_secret_rotated" });
  return json({ ok: true, secret });
}
