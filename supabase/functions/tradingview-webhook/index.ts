// POST /functions/v1/tradingview-webhook/{userWebhookSecret}
// Receives TradingView alerts. Validates secret (constant-time), schema,
// rate limit, dedupe → persists webhook_logs + signals → invokes process-signal.
import { serviceClient, json, rateLimit, audit } from "../_shared/db.ts";
import { constantTimeEqual, sha256Hex } from "../_shared/crypto.ts";
import { detectAssetClass } from "../_shared/engines/index.ts";
import type { RawAlert } from "../_shared/types.ts";

const MAX_BODY_BYTES = 8 * 1024;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = serviceClient();
  const url = new URL(req.url);
  const secret = url.pathname.split("/").filter(Boolean).pop() ?? "";
  const sourceIp = req.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown";

  // --- resolve webhook by secret (constant-time verify) ---------------------
  const { data: hook } = await db.from("tradingview_webhooks")
    .select("id,user_id,secret,active,rate_limit_per_min").eq("secret", secret).maybeSingle();

  if (!hook || !constantTimeEqual(secret, hook.secret) || !hook.active) {
    await db.from("webhook_logs").insert({ status: "rejected_secret", source_ip: sourceIp });
    return json({ error: "Invalid webhook" }, 401);
  }

  // --- user must be approved -------------------------------------------------
  const { data: profile } = await db.from("profiles")
    .select("id,status,default_mode").eq("id", hook.user_id).single();
  if (!profile || profile.status !== "approved") {
    await db.from("webhook_logs").insert({ user_id: hook.user_id, webhook_id: hook.id, status: "rejected_secret", error_detail: "account not approved", source_ip: sourceIp });
    return json({ error: "Account not active" }, 403);
  }

  // --- rate limit --------------------------------------------------------------
  const allowed = await rateLimit(db, "webhook", hook.id, hook.rate_limit_per_min ?? 60);
  if (!allowed) {
    await db.from("webhook_logs").insert({ user_id: hook.user_id, webhook_id: hook.id, status: "rate_limited", source_ip: sourceIp });
    return json({ error: "Rate limit exceeded" }, 429);
  }

  // --- parse + validate payload -----------------------------------------------
  const bodyText = await req.text();
  if (bodyText.length > MAX_BODY_BYTES) {
    await db.from("webhook_logs").insert({ user_id: hook.user_id, webhook_id: hook.id, status: "rejected_schema", error_detail: "payload too large", source_ip: sourceIp });
    return json({ error: "Payload too large" }, 413);
  }

  let alert: RawAlert;
  try {
    alert = JSON.parse(bodyText);
    if (typeof alert !== "object" || alert === null) throw new Error("not an object");
  } catch {
    await db.from("webhook_logs").insert({ user_id: hook.user_id, webhook_id: hook.id, status: "rejected_schema", error_detail: "invalid JSON", raw_payload: { text: bodyText.slice(0, 500) }, source_ip: sourceIp });
    return json({ error: "Body must be valid JSON. In TradingView, put the JSON template in the alert Message field." }, 400);
  }

  const assetClass = detectAssetClass(alert);
  const symbol = String(alert.symbol ?? alert.underlying ?? "").toUpperCase();
  const side = String(alert.side ?? alert.direction ?? "").toUpperCase();
  if (!assetClass || !symbol) {
    await db.from("webhook_logs").insert({ user_id: hook.user_id, webhook_id: hook.id, status: "rejected_schema", error_detail: `missing/unknown ${!assetClass ? "asset_class" : "symbol"}`, raw_payload: alert, source_ip: sourceIp });
    return json({ error: "Alert must include asset_class (futures|stocks|options|crypto|forex) and symbol/underlying" }, 400);
  }

  // --- dedupe: same user+symbol+side+strategy+entry bucket in a 5-min window --
  const windowBucket = Math.floor(Date.now() / (5 * 60 * 1000));
  const dedupeHash = await sha256Hex(
    [hook.user_id, assetClass, symbol, side, alert.strategy ?? "", alert.entry ?? "", windowBucket].join("|"),
  );

  const { data: log } = await db.from("webhook_logs").insert({
    user_id: hook.user_id, webhook_id: hook.id, status: "accepted",
    raw_payload: alert, dedupe_hash: dedupeHash, source_ip: sourceIp,
  }).select("id").single();

  // find or resolve strategy row
  let strategyId: string | null = null;
  if (alert.strategy) {
    const { data: strat } = await db.from("strategies")
      .select("id").eq("user_id", hook.user_id).eq("name", alert.strategy).maybeSingle();
    if (strat) strategyId = strat.id;
    else {
      const { data: created } = await db.from("strategies")
        .insert({ user_id: hook.user_id, name: alert.strategy, asset_class: assetClass })
        .select("id").single();
      strategyId = created?.id ?? null;
    }
  }

  // atomic dedupe via unique index (user_id, dedupe_hash)
  const { data: signal, error: sigErr } = await db.from("signals").insert({
    user_id: hook.user_id,
    webhook_log_id: log?.id,
    strategy_id: strategyId,
    asset_class: assetClass,
    symbol, side,
    status: "received",
    mode: profile.default_mode ?? "balanced",
    raw_payload: alert,
    dedupe_hash: dedupeHash,
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }).select("id").single();

  if (sigErr) {
    const isDupe = sigErr.code === "23505";
    await db.from("webhook_logs").update({ status: isDupe ? "duplicate" : "error", error_detail: isDupe ? null : sigErr.message }).eq("id", log?.id);
    if (isDupe) return json({ status: "duplicate", message: "Duplicate alert ignored (dedupe window)" }, 200);
    return json({ error: "Internal error" }, 500);
  }

  await audit(db, { user_id: hook.user_id, actor: "webhook", action: "signal_received", entity: "signals", entity_id: signal.id, detail: { symbol, assetClass, strategy: alert.strategy } });

  // --- kick off processing (async invoke of process-signal) --------------------
  fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/process-signal`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ signal_id: signal.id }),
  }).catch(() => { /* processing failures are visible via signal status */ });

  return json({ status: "accepted", signal_id: signal.id }, 200);
});
