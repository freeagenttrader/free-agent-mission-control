// Provider cache + usage logging. Every provider call in the system flows
// through cachedCall() — this is the cost-control chokepoint.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sha256Hex } from "../crypto.ts";

export const TTL_SECONDS = {
  quote: 30,
  trend: 300,
  news: 600,
  economic_calendar: 21600, // 6h
  earnings: 86400,
  insider: 86400,
  options_liquidity: 900,
} as const;

export async function cachedCall<T>(
  db: SupabaseClient,
  opts: {
    domain: "market_data" | "news" | "economic_calendar" | "insider_activity";
    provider: string;
    method: string;
    args: unknown[];
    ttlSec: number;
    userId?: string;
  },
  fetcher: () => Promise<T>,
): Promise<T> {
  const key = `${opts.domain}:${opts.provider}:${opts.method}:${await sha256Hex(JSON.stringify(opts.args))}`;
  const started = Date.now();

  const { data: hit } = await db.from("provider_cache")
    .select("payload").eq("cache_key", key).gt("expires_at", new Date().toISOString()).maybeSingle();

  if (hit) {
    await db.from("provider_usage_logs").insert({
      user_id: opts.userId ?? null, domain: opts.domain, provider: opts.provider,
      method: opts.method, cached: true, ok: true, latency_ms: Date.now() - started,
    });
    return hit.payload as T;
  }

  let ok = true;
  try {
    const result = await fetcher();
    await db.from("provider_cache").upsert({
      cache_key: key,
      payload: result as unknown as Record<string, unknown>,
      expires_at: new Date(Date.now() + opts.ttlSec * 1000).toISOString(),
    });
    return result;
  } catch (e) {
    ok = false;
    throw e;
  } finally {
    await db.from("provider_usage_logs").insert({
      user_id: opts.userId ?? null, domain: opts.domain, provider: opts.provider,
      method: opts.method, cached: false, ok, latency_ms: Date.now() - started,
    });
  }
}
