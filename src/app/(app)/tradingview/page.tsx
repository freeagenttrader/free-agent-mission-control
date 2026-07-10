"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const TEMPLATES: Record<string, object> = {
  Futures: { asset_class: "futures", symbol: "NQ", contract: "NQ", side: "BUY", strategy: "Atlas ORB", entry: 22650.25, stop: 22620.25, target: 22710.25, quantity: 1, timeframe: "5m", session: "NY Open", alert_type: "entry" },
  Stocks: { asset_class: "stocks", symbol: "AAPL", side: "BUY", strategy: "Momentum Breakout", entry: 215.5, stop: 210.0, target: 225.0, quantity_type: "shares", quantity: 10, timeframe: "15m" },
  Options: { asset_class: "options", underlying: "AAPL", direction: "BULLISH", strategy_type: "long_call", expiration_rule: "30-45 DTE", delta_min: 0.35, delta_max: 0.55, max_bid_ask_spread_percent: 10, entry_signal: "breakout", timeframe: "15m" },
  Crypto: { asset_class: "crypto", symbol: "BTC/USD", side: "BUY", strategy: "Crypto Trend", entry: 65000, stop: 63500, target: 69000, position_size_percent: 5 },
  Forex: { asset_class: "forex", symbol: "EUR/USD", side: "BUY", strategy: "London Breakout", entry: 1.085, stop: 1.08, target: 1.095, lot_size: 0.1, session: "London" },
};

export default function TradingViewSetup() {
  const [webhookUrl, setWebhookUrl] = useState("");
  const [tab, setTab] = useState("Futures");
  const [copied, setCopied] = useState("");
  const [logs, setLogs] = useState<{ status: string; received_at: string; error_detail?: string }[]>([]);
  const [testResult, setTestResult] = useState("");

  useEffect(() => {
    (async () => {
      const sb = supabase();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return;
      const { data: hook } = await sb.from("tradingview_webhooks").select("secret").eq("user_id", user.id).single();
      if (hook) setWebhookUrl(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tradingview-webhook/${hook.secret}`);
      const { data: wl } = await sb.from("webhook_logs").select("status,received_at,error_detail").order("received_at", { ascending: false }).limit(10);
      setLogs(wl ?? []);
    })();
  }, []);

  function copy(text: string, which: string) {
    navigator.clipboard.writeText(text);
    setCopied(which);
    setTimeout(() => setCopied(""), 1500);
  }

  async function sendTest() {
    setTestResult("Sending…");
    try {
      const res = await fetch(webhookUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(TEMPLATES[tab]) });
      const j = await res.json();
      setTestResult(res.ok ? `✓ Accepted — signal ${j.signal_id ?? j.status}` : `✗ ${j.error}`);
    } catch (e) {
      setTestResult(`✗ ${(e as Error).message}`);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="font-bold text-2xl">TradingView Connection</h1>

      <div className="card p-5">
        <div className="label mb-2">Your private webhook URL</div>
        <div className="flex gap-2">
          <code className="input font-mono text-xs overflow-x-auto whitespace-nowrap">{webhookUrl || "loading…"}</code>
          <button className="btn-neutral shrink-0" onClick={() => copy(webhookUrl, "url")}>{copied === "url" ? "Copied ✓" : "Copy"}</button>
        </div>
        <p className="text-muted text-xs mt-2">Treat this like a password — anyone with this URL can send signals to your account. You can rotate it any time from Account settings.</p>
      </div>

      <div className="card p-5">
        <div className="label mb-3">Alert message templates</div>
        <div className="flex gap-2 mb-3 overflow-x-auto">
          {Object.keys(TEMPLATES).map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={`chip cursor-pointer whitespace-nowrap ${tab === t ? "text-mission border-mission/40 bg-mission/10" : "text-muted border-line bg-panel2"}`}>{t}</button>
          ))}
        </div>
        <pre className="bg-panel2 border border-line rounded-lg p-3 font-mono text-xs overflow-x-auto">{JSON.stringify(TEMPLATES[tab], null, 2)}</pre>
        <div className="flex gap-2 mt-3">
          <button className="btn-neutral" onClick={() => copy(JSON.stringify(TEMPLATES[tab], null, 2), "tpl")}>{copied === "tpl" ? "Copied ✓" : "Copy template"}</button>
          <button className="btn-approve" onClick={sendTest} disabled={!webhookUrl}>Send test alert</button>
          {testResult && <span className="text-sm self-center font-mono">{testResult}</span>}
        </div>
      </div>

      <div className="card p-5">
        <div className="label mb-3">Setup steps</div>
        <ol className="text-sm text-muted space-y-2 list-decimal list-inside">
          <li>In TradingView, open your strategy/indicator and click <span className="text-ink">Create Alert</span>.</li>
          <li>Under <span className="text-ink">Notifications</span>, enable <span className="text-ink">Webhook URL</span> and paste your private URL above.</li>
          <li>In the <span className="text-ink">Message</span> box, paste the JSON template for your market and adjust values (or use TradingView placeholders like <code className="font-mono">{"{{close}}"}</code> for entry).</li>
          <li>Save the alert, then press <span className="text-ink">Send test alert</span> here to verify the pipeline.</li>
          <li>Fire a real alert — it appears on your Mission Board within seconds.</li>
        </ol>
      </div>

      <div className="card p-5">
        <div className="label mb-3">Common TradingView mistakes</div>
        <ul className="help-text space-y-1.5">
          <li>• <span className="text-ink">Webhook URL in the wrong box</span> — it goes under Notifications → Webhook URL, not in the alert message.</li>
          <li>• <span className="text-ink">Message isn&apos;t valid JSON</span> — paste a template exactly; a missing quote or comma gets the alert rejected (you&apos;ll see it in the log below).</li>
          <li>• <span className="text-ink">Free TradingView plan</span> — webhooks require a paid TradingView plan (Essential and up).</li>
          <li>• <span className="text-ink">Alert set to &quot;Once&quot;</span> — set trigger to &quot;Once per bar close&quot; or your strategy&apos;s intent, or it fires a single time and stops.</li>
          <li>• <span className="text-ink">Identical alerts within 5 minutes</span> — deduped automatically; the log shows DUPLICATE, which is expected.</li>
        </ul>
      </div>

      <div className="card p-5">
        <div className="label mb-3">Recent webhook activity</div>
        {logs.length === 0 && <p className="text-muted text-xs">No webhook calls yet.</p>}
        {logs.map((l, i) => (
          <p key={i} className="font-mono text-xs mb-1">
            <span className={l.status === "accepted" ? "text-mission" : l.status === "duplicate" ? "text-amber" : "text-danger"}>{l.status.toUpperCase()}</span>
            {" · "}{new Date(l.received_at).toLocaleString()}{l.error_detail ? ` — ${l.error_detail}` : ""}
          </p>
        ))}
      </div>
    </div>
  );
}
