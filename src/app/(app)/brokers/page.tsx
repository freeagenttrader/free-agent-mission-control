"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase, callFn } from "@/lib/supabase";
import BrokerWizard from "@/components/BrokerWizard";

interface BrokerDef {
  id: string; name: string; markets: string[]; difficulty: "Easy" | "Moderate" | "Advanced";
  paper: boolean; live: boolean; ready: boolean;             // ready = working adapter today
  blurb: string; security: string;
  fields: { key: string; label: string; help?: string }[];
  steps: string[];
}

const CATALOG: BrokerDef[] = [
  {
    id: "paper", name: "Paper Trading", markets: ["futures", "stocks", "options", "crypto", "forex"],
    difficulty: "Easy", paper: true, live: false, ready: true,
    blurb: "Built-in simulator with realistic slippage. Always available — perfect for testing alerts and building a track record before going live.",
    security: "No credentials needed. Nothing leaves the app.",
    fields: [],
    steps: ["Click Enable — that's it. Approved signals fill instantly at simulated prices.", "Set your starting balance and reset anytime in Profile & Settings → Trading."],
  },
  {
    id: "alpaca", name: "Alpaca", markets: ["stocks", "crypto"],
    difficulty: "Easy", paper: true, live: true, ready: true,
    blurb: "Commission-free stocks and crypto with a first-class API. The fastest path to live execution — free paper keys in minutes.",
    security: "API keys are encrypted (AES-256) server-side and never shown in your browser again. Start with PAPER keys.",
    fields: [
      { key: "apiKeyId", label: "API Key ID", help: "From app.alpaca.markets → API Keys" },
      { key: "apiSecretKey", label: "API Secret Key" },
    ],
    steps: [
      "Create a free account at alpaca.markets and open the dashboard.",
      "Generate PAPER API keys (toggle 'Paper' in the top-left first).",
      "Paste both keys here, keep environment on Paper, and click Connect & Test.",
      "We'll verify the connection and sync your account balance.",
    ],
  },
  {
    id: "ninjatrader", name: "NinjaTrader 8 Bridge", markets: ["futures"],
    difficulty: "Advanced", paper: true, live: true, ready: true,
    blurb: "Route approved futures orders into YOUR NinjaTrader 8 — your NT8 account, ATM strategies, and broker do the execution.",
    security: "Mission Control never sees your NT8 or broker credentials. The bridge uses a private token and only delivers orders you approved.",
    fields: [],
    steps: [
      "Click Connect to generate your private bridge token.",
      "In NT8: NinjaScript Editor → AddOns → New AddOn → paste ninjatrader/FreeAgentBridge.cs → compile (F5).",
      "Restart NT8, open Control Center → New → Free Agent Bridge.",
      "Paste your bridge URL + token, pick your NT8 account, click Start Bridge.",
      "Status turns Connected here once the bridge polls (within ~1 minute).",
    ],
  },
  {
    id: "tradestation", name: "TradeStation", markets: ["stocks", "options", "futures"],
    difficulty: "Moderate", paper: true, live: true, ready: false,
    blurb: "Broad multi-asset coverage including options and futures. Requires a TradeStation developer API application (OAuth).",
    security: "Uses OAuth tokens (never your password). Tokens are encrypted at rest and refreshed automatically.",
    fields: [
      { key: "clientId", label: "API Client ID", help: "From the TradeStation developer portal" },
      { key: "clientSecret", label: "API Client Secret" },
    ],
    steps: [
      "Apply for API access at api.tradestation.com (developer portal).",
      "Create an application to receive a Client ID + Secret.",
      "Save credentials here — the adapter activates in an upcoming release, and your setup will be ready on day one.",
    ],
  },
  {
    id: "tradovate", name: "Tradovate", markets: ["futures"],
    difficulty: "Moderate", paper: true, live: true, ready: false,
    blurb: "Modern futures broker with a clean REST API. Requires a funded account for API access.",
    security: "Credentials encrypted at rest; used only server-side.",
    fields: [
      { key: "username", label: "Tradovate username" },
      { key: "password", label: "Password" },
      { key: "cid", label: "API Client ID", help: "From Tradovate API settings" },
      { key: "sec", label: "API Client Secret" },
    ],
    steps: [
      "Enable API access inside your funded Tradovate account (Settings → API).",
      "Save credentials here — the adapter activates in an upcoming release.",
    ],
  },
  {
    id: "ibkr", name: "Interactive Brokers", markets: ["stocks", "options", "futures", "forex"],
    difficulty: "Advanced", paper: true, live: true, ready: false,
    blurb: "The widest market coverage available — with the most involved setup. IBKR requires their Gateway/TWS software or Client Portal API running alongside.",
    security: "Connection runs through IBKR's own gateway; Mission Control stores only session configuration, never your IBKR password.",
    fields: [],
    steps: [
      "Setup checklist (adapter in development):",
      "① An IBKR Pro account with API access enabled.",
      "② IB Gateway or TWS running with API connections allowed.",
      "③ Paper account recommended for first tests.",
      "This integration is planned — complexity is high, so it ships after TradeStation/Tradovate.",
    ],
  },
  {
    id: "crypto_exchange", name: "Crypto Exchanges", markets: ["crypto"],
    difficulty: "Moderate", paper: true, live: true, ready: false,
    blurb: "Direct exchange connections (Coinbase Advanced, Kraken, and others) through one generic adapter.",
    security: "Exchange API keys should be created with TRADE permission only — never enable withdrawals on keys you paste anywhere.",
    fields: [],
    steps: ["In development. Until then, Alpaca covers major crypto pairs with the same safety pipeline."],
  },
  {
    id: "robinhood", name: "Robinhood", markets: ["stocks", "options", "crypto"],
    difficulty: "Easy", paper: false, live: false, ready: false,
    blurb: "Integration pending official API support. We only build on officially supported broker APIs — no unofficial workarounds that could put your account at risk.",
    security: "Not applicable — no connection path is offered until Robinhood provides an official trading API for this use case.",
    fields: [],
    steps: ["Nothing to set up yet. If Robinhood ships an official public trading API, it slots straight into the adapter framework."],
  },
];

interface Conn { id: string; broker: string; environment: string; status: string; last_error: string | null; default_for_asset_classes: string[]; }

export default function Brokers() {
  const [conns, setConns] = useState<Conn[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const { data } = await supabase().from("broker_connections").select("*").order("created_at");
    setConns((data ?? []) as Conn[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function test(connId: string) {
    setMsg("Testing…");
    try {
      const r = await callFn<{ ok: boolean; error?: string }>("trade-decision", { action: "broker_test", connection_id: connId });
      setMsg(r.ok ? "✓ Connection healthy" : `✗ ${r.error}`);
    } catch (e) { setMsg(`✗ ${(e as Error).message}`); }
    load();
  }

  async function remove(connId: string, name: string) {
    if (!confirm(`Disconnect ${name}? Stored credentials are deleted. Working orders at the broker are unaffected.`)) return;
    await supabase().from("broker_connections").delete().eq("id", connId);
    load();
  }

  const active = CATALOG.find((c) => c.id === open);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Brokers</h1>
        <p className="help-text mt-1">Start with paper trading — connect a broker when you&apos;re ready for live execution. Every connection can be revoked in one click.</p>
      </div>
      {msg && <div className="card p-3 text-sm">{msg}</div>}

      {conns.length > 0 && (
        <div className="space-y-2">
          <h2 className="font-semibold text-sm">Connected</h2>
          {conns.map((c) => {
            const def = CATALOG.find((x) => x.id === c.broker);
            return (
              <div key={c.id} className="card p-4 flex flex-wrap items-center gap-3">
                <span className="font-semibold">{def?.name ?? c.broker}</span>
                <span className={c.environment === "live" ? "chip-danger" : "chip-classified"}>{c.environment}</span>
                <span className={c.status === "connected" ? "chip-secure" : def?.ready === false ? "chip-ghost" : "chip-warn"}>
                  {def?.ready === false ? "saved — pending adapter" : c.status}
                </span>
                {c.default_for_asset_classes?.length > 0 && <span className="text-xs text-muted">default for {c.default_for_asset_classes.join(", ")}</span>}
                {c.last_error && def?.ready !== false && <span className="text-danger text-xs">{c.last_error}</span>}
                <span className="ml-auto flex gap-2">
                  {def?.ready && <button className="btn-neutral !py-1 text-xs" onClick={() => test(c.id)}>Test</button>}
                  <button className="btn-reject !py-1 text-xs" onClick={() => remove(c.id, def?.name ?? c.broker)}>Disconnect</button>
                </span>
              </div>
            );
          })}
        </div>
      )}

      <h2 className="font-semibold text-sm">Available brokers</h2>
      <div className="grid md:grid-cols-2 gap-4">
        {CATALOG.map((b) => (
          <div key={b.id} className="card p-5">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-bold">{b.name}</h3>
              <span className={b.ready ? "chip-secure" : "chip-ghost"}>{b.ready ? "Available now" : b.id === "robinhood" ? "Pending official API" : "Coming soon"}</span>
              <span className="chip-ghost ml-auto">{b.difficulty} setup</span>
            </div>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {b.markets.map((m) => <span key={m} className="chip-classified">{m}</span>)}
              {b.paper && <span className="chip-ghost">paper</span>}
              {b.live && <span className="chip-ghost">live</span>}
            </div>
            <p className="help-text mt-3">{b.blurb}</p>
            <p className="text-xs text-muted mt-2">🔒 {b.security}</p>
            <button className={b.ready ? "btn-intel mt-4 w-full" : "btn-neutral mt-4 w-full"}
              disabled={b.id === "robinhood"}
              onClick={() => setOpen(b.id)}>
              {b.id === "robinhood" ? "Not available" : b.ready ? (b.id === "paper" ? "Enable" : "Set up") : "Prepare setup"}
            </button>
          </div>
        ))}
      </div>

      {active && (
        <BrokerWizard
          broker={{
            id: active.id, name: active.name, markets: active.markets, ready: active.ready,
            difficulty: active.difficulty, security: active.security, fields: active.fields, steps: active.steps,
          }}
          onClose={() => setOpen(null)}
          onDone={load}
        />
      )}

      <p className="text-xs text-muted">Credentials are AES-256 encrypted server-side, never rendered in your browser again, and revocable anytime here or in <Link href="/profile" className="text-intel">Settings → Security</Link>. Every connection change is written to your audit log.</p>
    </div>
  );
}
