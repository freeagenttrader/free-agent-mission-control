// Service-role Supabase client + small helpers used by all edge functions.
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export function serviceClient(): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
}

/** Client bound to the caller's JWT — RLS applies. Use for user-initiated reads. */
export function userClient(authHeader: string): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } },
  );
}

export async function audit(
  db: SupabaseClient,
  entry: { user_id?: string | null; actor: string; action: string; entity?: string; entity_id?: string; detail?: unknown },
) {
  await db.from("audit_logs").insert({ ...entry, detail: entry.detail ?? null });
}

/** Sliding-window rate limit backed by the atomic bump_rate_limit() SQL
 *  function (single upsert-increment — safe under concurrent bursts).
 *  Fails open on RPC error so a limiter outage never halts trading ops. */
export async function rateLimit(db: SupabaseClient, scope: string, key: string, maxPerWindow: number, windowSec = 60): Promise<boolean> {
  const { data, error } = await db.rpc("bump_rate_limit", {
    p_scope: scope, p_key: key, p_window_sec: windowSec,
  });
  if (error) {
    console.error("rate_limit rpc failed:", error.message);
    return true;
  }
  return (data as number) <= maxPerWindow;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders() },
  });
}

export function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": Deno.env.get("APP_ORIGIN") ?? "*",
    "access-control-allow-headers": "authorization, content-type, x-client-info, apikey",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
}

export function handleOptions(req: Request): Response | null {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
  return null;
}
