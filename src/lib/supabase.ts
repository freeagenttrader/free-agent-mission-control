"use client";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!client) {
    client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
  }
  return client;
}

/** Call an edge function with the current session JWT. */
export async function callFn<T = Record<string, unknown>>(fn: string, body: unknown): Promise<T> {
  const sb = supabase();
  const { data: { session } } = await sb.auth.getSession();
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/${fn}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${session?.access_token ?? ""}`,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})${json.reasons ? ": " + json.reasons.join("; ") : ""}`);
  return json as T;
}

// ------- shared UI types (mirror of backend rows we render) -------
export interface SignalRow {
  id: string;
  asset_class: "futures" | "stocks" | "options" | "crypto" | "forex";
  symbol: string;
  side: string;
  status: string;
  mode: string;
  normalized: {
    entry?: number; stop?: number; target?: number;
    quantity?: number; quantityType?: string; strategyName?: string;
    rewardRiskRatio?: number; estimatedRiskUsd?: number;
  } | null;
  warnings: string[];
  created_at: string;
}
export interface ScoreRow { score: number; grade: string; blocked: boolean; block_reasons: string[]; breakdown: { name: string; status: string; points: number; detail?: string }[]; }
export interface LunaRow { summary: string; risk_level: string; recommended_user_action: string; warnings: string[]; plain_english_reason: string; provider: string; }

export const GRADE_COLOR: Record<string, string> = {
  A: "text-mission border-mission/40 bg-mission/10",
  B: "text-intel border-intel/40 bg-intel/10",
  C: "text-amber border-amber/40 bg-amber/10",
  D: "text-amber border-amber/60 bg-amber/20",
  F: "text-danger border-danger/40 bg-danger/10",
};

export const ASSET_LABEL: Record<string, string> = {
  futures: "FUT", stocks: "STK", options: "OPT", crypto: "CRY", forex: "FX",
};
