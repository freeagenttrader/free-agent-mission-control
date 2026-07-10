// Signal processing pipeline: normalize → enrich → score → Luna → notify.
// Invoked service-to-service by tradingview-webhook (and replayable by admins).
import { serviceClient, json, audit, rateLimit } from "../_shared/db.ts";
import { decryptJson } from "../_shared/crypto.ts";
import { getEngine } from "../_shared/engines/index.ts";
import { scoreSignal } from "../_shared/scoring/ruleEngine.ts";
import { cachedCall, TTL_SECONDS } from "../_shared/providers/cache.ts";
import { makeMarketDataProvider } from "../_shared/providers/marketData/index.ts";
import { makeNewsProvider } from "../_shared/providers/news/index.ts";
import { makeEconomicProvider } from "../_shared/providers/economicCalendar/index.ts";
import { makeInsiderProvider } from "../_shared/providers/insiderActivity/index.ts";
import { LUNA_SYSTEM_PROMPT, fallbackSummary, lunaUserPrompt, makeAIProvider } from "../_shared/providers/ai/index.ts";
import { notify } from "../_shared/notify.ts";
import type { ContextSnapshot, LunaInput, LunaOutput, RiskRules, SignalMode } from "../_shared/types.ts";
import { riskLevelForGrade } from "../_shared/types.ts";

async function resolveProviderKey(db: ReturnType<typeof serviceClient>, userId: string, domain: string, provider: string, planAllowsShared: boolean): Promise<string | undefined> {
  // 1) user's own key
  const { data } = await db.from("provider_keys_encrypted").select("ciphertext")
    .eq("user_id", userId).eq("domain", domain).eq("provider", provider).maybeSingle();
  if (data) {
    const creds = await decryptJson<{ apiKey: string }>(data.ciphertext);
    return creds.apiKey;
  }
  // 2) Free Agent shared key (paid plans only)
  if (planAllowsShared) {
    const envKey = Deno.env.get(`${provider.toUpperCase()}_API_KEY`);
    if (envKey) return envKey;
  }
  return undefined; // → mock provider
}

Deno.serve(async (req) => {
  // Service-role only
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.includes(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "___")) {
    return json({ error: "Forbidden" }, 403);
  }
  const { signal_id } = await req.json();
  const db = serviceClient();

  const { data: sig } = await db.from("signals").select("*").eq("id", signal_id).single();
  if (!sig) return json({ error: "Signal not found" }, 404);
  if (!["received", "delayed"].includes(sig.status)) return json({ status: "already_processed" }, 200);

  const userId = sig.user_id as string;
  const mode = sig.mode as SignalMode;

  // ---------------------------------------------------------- 1. normalize --
  const engine = getEngine(sig.asset_class);
  const result = engine.normalize(sig.raw_payload);
  if (!result.ok || !result.signal) {
    await db.from("signals").update({ status: "failed", warnings: result.errors }).eq("id", signal_id);
    await audit(db, { user_id: userId, actor: "system", action: "signal_normalize_failed", entity: "signals", entity_id: signal_id, detail: { errors: result.errors } });
    await notify(db, { userId, type: "signal_blocked", severity: "warning", title: `Signal rejected: ${sig.symbol}`, body: result.errors.join("; "), signalId: signal_id });
    return json({ status: "failed", errors: result.errors }, 200);
  }
  const normalized = result.signal;
  await db.from("signals").update({ status: "normalized", normalized, warnings: normalized.warnings }).eq("id", signal_id);

  // ------------------------------------------------------------- 2. enrich --
  const { data: profile } = await db.from("profiles").select("plan_id,live_trading_enabled,enabled_asset_classes").eq("id", userId).single();
  const { data: plan } = await db.from("plans").select("*").eq("id", profile?.plan_id ?? "recruit").single();
  const allowShared = !!plan?.allow_shared_keys;

  const context: ContextSnapshot = { symbol: normalized.symbol, degraded: false, providersUsed: {} };

  // Signal-only mode = zero provider calls (cost control)
  if (mode !== "signal_only") {
    // reuse a snapshot for the same symbol within 5 minutes (any user) — cost control
    const { data: recent } = await db.from("signal_context_snapshots")
      .select("*").eq("symbol", normalized.symbol)
      .gt("created_at", new Date(Date.now() - 5 * 60000).toISOString())
      .order("created_at", { ascending: false }).limit(1).maybeSingle();

    if (recent) {
      Object.assign(context, {
        quote: recent.quote, trend: recent.trend, news: recent.news,
        economicEvents: recent.economic_events, insider: recent.insider,
        earnings: recent.earnings, optionsLiquidity: recent.options_liquidity,
        volatility: recent.volatility, degraded: recent.degraded,
        providersUsed: { ...recent.providers_used, reused_snapshot: "true" },
      });
    } else {
      const providerCallsOk = await rateLimit(db, "provider", userId, plan?.provider_calls_per_day ?? 50, 86400);
      const mdName = providerCallsOk ? (Deno.env.get("MARKET_DATA_PROVIDER") ?? "mock") : "mock";
      const mdKey = await resolveProviderKey(db, userId, "market_data", mdName, allowShared);
      const md = makeMarketDataProvider(mdName, mdKey);
      context.providersUsed.market_data = md.name;

      try {
        context.quote = await cachedCall(db, { domain: "market_data", provider: md.name, method: "getQuote", args: [normalized.symbol], ttlSec: TTL_SECONDS.quote, userId },
          () => md.getQuote(normalized.symbol, normalized.assetClass)) ?? undefined;
        context.trend = await cachedCall(db, { domain: "market_data", provider: md.name, method: "getTrend", args: [normalized.symbol, ["1h"]], ttlSec: TTL_SECONDS.trend, userId },
          () => md.getTrend(normalized.symbol, normalized.assetClass, ["1h"]));
      } catch { context.degraded = true; }

      if (["stocks", "options"].includes(normalized.assetClass)) {
        try {
          if (md.getEarnings) {
            context.earnings = await cachedCall(db, { domain: "market_data", provider: md.name, method: "getEarnings", args: [normalized.symbol], ttlSec: TTL_SECONDS.earnings, userId },
              () => md.getEarnings!(normalized.symbol)) ?? undefined;
          }
          const insName = Deno.env.get("INSIDER_PROVIDER") ?? "mock";
          const ins = makeInsiderProvider(insName, await resolveProviderKey(db, userId, "insider_activity", insName, allowShared));
          context.providersUsed.insider = ins.name;
          context.insider = await cachedCall(db, { domain: "insider_activity", provider: ins.name, method: "getRecentActivity", args: [normalized.symbol, 14], ttlSec: TTL_SECONDS.insider, userId },
            () => ins.getRecentActivity(normalized.symbol, 14));
        } catch { context.degraded = true; }

        try {
          const newsName = Deno.env.get("NEWS_PROVIDER") ?? "mock";
          const news = makeNewsProvider(newsName, await resolveProviderKey(db, userId, "news", newsName, allowShared));
          context.providersUsed.news = news.name;
          context.news = await cachedCall(db, { domain: "news", provider: news.name, method: "getHeadlines", args: [normalized.symbol, 24], ttlSec: TTL_SECONDS.news, userId },
            () => news.getHeadlines(normalized.symbol, 24));
        } catch { context.degraded = true; }
      }

      if (normalized.assetClass === "options") {
        try {
          if (md.getOptionsLiquidity) {
            context.optionsLiquidity = await cachedCall(db, { domain: "market_data", provider: md.name, method: "getOptionsLiquidity", args: [normalized.symbol], ttlSec: TTL_SECONDS.options_liquidity, userId },
              () => md.getOptionsLiquidity!(normalized.symbol)) ?? undefined;
          }
        } catch { context.degraded = true; }
      }

      // economic calendar — shared across all users, always cached hard
      try {
        const ecName = Deno.env.get("ECON_PROVIDER") ?? "mock";
        const ec = makeEconomicProvider(ecName, await resolveProviderKey(db, userId, "economic_calendar", ecName, allowShared));
        context.providersUsed.economic_calendar = ec.name;
        const from = new Date().toISOString();
        const to = new Date(Date.now() + 24 * 36e5).toISOString();
        context.economicEvents = await cachedCall(db, { domain: "economic_calendar", provider: ec.name, method: "getEvents", args: [from.slice(0, 10), to.slice(0, 10)], ttlSec: TTL_SECONDS.economic_calendar, userId },
          () => ec.getEvents(from, to, "medium"));
      } catch { context.degraded = true; }
    }

    await db.from("signal_context_snapshots").insert({
      signal_id, user_id: userId, symbol: normalized.symbol,
      quote: context.quote ?? null, trend: context.trend ?? null, news: context.news ?? null,
      economic_events: context.economicEvents ?? null, insider: context.insider ?? null,
      earnings: context.earnings ?? null, options_liquidity: context.optionsLiquidity ?? null,
      volatility: context.volatility ?? null, degraded: context.degraded, providers_used: context.providersUsed,
    });
    await db.from("signals").update({ status: "enriched" }).eq("id", signal_id);
  }

  // -------------------------------------------------------------- 3. score --
  const { data: rules } = await db.from("risk_rules").select("*").eq("user_id", userId).single();
  const today = new Date(); today.setHours(0, 0, 0, 0);

  const [{ count: tradesToday }, { count: tradesStrat }, { data: killRows }, { data: papers }] = await Promise.all([
    db.from("trade_decisions").select("id", { count: "exact", head: true }).eq("user_id", userId).in("decision", ["approve_live", "paper"]).gte("decided_at", today.toISOString()),
    db.from("trade_decisions").select("id, signals!inner(strategy_id)", { count: "exact", head: true }).eq("user_id", userId).in("decision", ["approve_live", "paper"]).eq("signals.strategy_id", sig.strategy_id).gte("decided_at", today.toISOString()),
    db.from("kill_switches").select("id,scope,broker,strategy_id").eq("active", true).or(`user_id.eq.${userId},scope.eq.global`),
    db.from("paper_trades").select("pnl,closed_at").eq("user_id", userId).gte("created_at", today.toISOString()),
  ]);

  const killSwitchActive = (killRows ?? []).some((k) =>
    k.scope === "global" || k.scope === "user" || (k.scope === "strategy" && k.strategy_id === sig.strategy_id));
  const dailyPnl = (papers ?? []).reduce((s, p) => s + Number(p.pnl ?? 0), 0);
  const losses = (papers ?? []).filter((p) => Number(p.pnl ?? 0) < 0 && p.closed_at);
  const lastLossAt = losses.sort((a, b) => (b.closed_at! > a.closed_at! ? 1 : -1))[0]?.closed_at ?? undefined;

  const score = scoreSignal({
    signal: normalized, context, rules: rules as RiskRules, mode,
    state: {
      tradesToday: tradesToday ?? 0,
      tradesTodayForStrategy: tradesStrat ?? 0,
      dailyPnl, lastLossAt,
      consecutiveWins: 0,
      isDuplicate: false, // dedupe already enforced at ingest via unique index
      killSwitchActive,
      liveTradingEnabled: !!profile?.live_trading_enabled,
    },
  });

  await db.from("rule_checks").insert(score.checks.map((c) => ({
    signal_id, user_id: userId, name: c.name, status: c.status, points: c.points, detail: c.detail ?? null,
  })));
  await db.from("trade_scores").insert({
    signal_id, user_id: userId, score: score.score, grade: score.grade,
    blocked: score.blocked, block_reasons: score.blockReasons, breakdown: score.checks,
  });

  // mode gate
  const blocked = score.blocked && mode !== "signal_only";
  await db.from("signals").update({ status: blocked ? "blocked" : "scored" }).eq("id", signal_id);

  // ---------------------------------------------------------------- 4. luna --
  const lunaInput: LunaInput = {
    asset_class: normalized.assetClass, symbol: normalized.symbol, side: normalized.side,
    strategy: normalized.strategyName, entry: normalized.entry, stop: normalized.stop, target: normalized.target,
    rule_score: score.score, grade: score.grade, risk_level: riskLevelForGrade(score.grade), mode,
    checks: score.checks.map((c) => ({ name: c.name, status: c.status, detail: c.detail })),
    context_notes: [
      ...(context.news ?? []).slice(0, 3).map((n) => `News: ${n.headline}`),
      ...(context.economicEvents ?? []).filter((e) => e.impact === "high").slice(0, 3).map((e) => `Econ: ${e.event} at ${e.eventTime}`),
    ],
  };

  let luna: LunaOutput = fallbackSummary(lunaInput);
  let lunaProvider = "fallback";
  const wantAI = ["luna_review", "balanced", "strict", "custom"].includes(mode) && (plan?.ai_calls_per_day ?? 0) > 0 && !blocked;
  if (wantAI) {
    const aiOk = await rateLimit(db, "ai", userId, plan?.ai_calls_per_day ?? 0, 86400);
    if (aiOk) {
      const aiName = Deno.env.get("AI_PROVIDER") ?? "mock";
      const aiKey = await resolveProviderKey(db, userId, "ai", aiName, allowShared);
      const ai = makeAIProvider(aiName, aiKey);
      lunaProvider = ai.name;
      try {
        const { json: out, usage } = await ai.generateJson(LUNA_SYSTEM_PROMPT, lunaUserPrompt(lunaInput));
        luna = out as unknown as LunaOutput;
        await db.from("ai_usage_logs").insert({ user_id: userId, provider: ai.name, purpose: "mission_briefing", tokens_in: usage.tokensIn, tokens_out: usage.tokensOut, cost_usd: usage.costUsd, ok: true });
      } catch {
        lunaProvider = "fallback";
        luna = fallbackSummary(lunaInput);
        await db.from("ai_usage_logs").insert({ user_id: userId, provider: aiName, purpose: "mission_briefing", ok: false });
      }
    }
  }

  await db.from("luna_summaries").insert({
    signal_id, user_id: userId, kind: "mission_briefing", provider: lunaProvider,
    summary: luna.summary, risk_level: luna.risk_level,
    recommended_user_action: luna.recommended_user_action,
    warnings: luna.warnings ?? [], plain_english_reason: luna.plain_english_reason,
  });

  // -------------------------------------------------------------- 5. notify --
  const finalStatus = blocked ? "blocked" : "awaiting_approval";
  await db.from("signals").update({ status: finalStatus }).eq("id", signal_id);
  await audit(db, { user_id: userId, actor: "system", action: `signal_${finalStatus}`, entity: "signals", entity_id: signal_id, detail: { score: score.score, grade: score.grade } });

  await notify(db, {
    userId,
    type: blocked ? "signal_blocked" : "approval_required",
    severity: blocked ? "warning" : "info",
    title: blocked
      ? `Blocked: ${normalized.symbol} ${normalized.side} (${score.blockReasons[0] ?? "rule violation"})`
      : `${normalized.strategyName}: ${normalized.symbol} ${normalized.side} — Grade ${score.grade}`,
    body: luna.summary,
    signalId: signal_id,
  });

  return json({ status: finalStatus, score: score.score, grade: score.grade }, 200);
});
