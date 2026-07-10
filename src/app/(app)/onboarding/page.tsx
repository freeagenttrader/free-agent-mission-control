"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { getPushState, subscribePush, PushState } from "@/lib/push";

const STEPS = [
  "Welcome", "Markets", "Trading Mode", "Alert Strictness", "TradingView",
  "Broker", "Risk Preset", "Notifications", "Demo Signal", "Finish",
];

const DEMO_ALERT = {
  asset_class: "futures", symbol: "NQ", contract: "NQ", side: "BUY",
  strategy: "Demo Signal", entry: 22650.25, stop: 22620.25, target: 22710.25,
  quantity: 1, timeframe: "5m", session: "NY Open", alert_type: "entry",
};

export default function Onboarding() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [markets, setMarkets] = useState<string[]>([]);
  const [tradingMode, setTradingMode] = useState("paper");
  const [mode, setMode] = useState("balanced");
  const [riskPreset, setRiskPreset] = useState("balanced");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [lastAlert, setLastAlert] = useState<string | null>(null);
  const [testResult, setTestResult] = useState("");
  const [push, setPush] = useState<PushState>("unsupported");
  const [emailAlerts, setEmailAlerts] = useState(false);
  const [demoSent, setDemoSent] = useState(false);

  useEffect(() => {
    (async () => {
      const sb = supabase();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return router.push("/login");
      const [{ data: p }, { data: hook }, { data: wl }] = await Promise.all([
        sb.from("profiles").select("onboarding_step,enabled_asset_classes,default_mode").eq("id", user.id).single(),
        sb.from("tradingview_webhooks").select("secret").eq("user_id", user.id).single(),
        sb.from("webhook_logs").select("received_at").eq("status", "accepted").order("received_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      setStep(Math.min(p?.onboarding_step ?? 0, STEPS.length - 1));
      if (p?.enabled_asset_classes?.length) setMarkets(p.enabled_asset_classes);
      if (p?.default_mode) setMode(p.default_mode);
      if (hook) setWebhookUrl(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tradingview-webhook/${hook.secret}`);
      if (wl) setLastAlert(wl.received_at);
      getPushState().then(setPush).catch(() => {});
    })();
  }, [router]);

  async function saveAndNext() {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    const next = step + 1;

    if (step === 1) {
      await sb.from("profiles").update({ enabled_asset_classes: markets, onboarding_step: next }).eq("id", user!.id);
    } else if (step === 2) {
      const prefs = { default_execution: tradingMode, position_sizing: "fixed", risk_preset: riskPreset };
      await sb.from("profiles").update({ trading_preferences: prefs, onboarding_step: next }).eq("id", user!.id);
      if (tradingMode === "live") {
        // live still requires the full Live Trading checklist — keep the safety on
        await sb.from("risk_rules").update({ approval_only: true }).eq("user_id", user!.id);
      }
    } else if (step === 3) {
      await sb.from("profiles").update({ default_mode: mode, onboarding_step: next }).eq("id", user!.id);
    } else if (step === 6) {
      const presets: Record<string, object> = {
        conservative: { max_trades_per_day: 3, max_daily_loss: 250, max_risk_per_trade: 100, max_position_size: 1, cooldown_after_loss_min: 30 },
        balanced: { max_trades_per_day: 5, max_daily_loss: 500, max_risk_per_trade: 200, max_position_size: 2, cooldown_after_loss_min: 15 },
        aggressive: { max_trades_per_day: 10, max_daily_loss: 1000, max_risk_per_trade: 400, max_position_size: 5, cooldown_after_loss_min: 10 },
      };
      if (riskPreset !== "custom") await sb.from("risk_rules").update(presets[riskPreset]).eq("user_id", user!.id);
      await sb.from("profiles").update({ onboarding_step: next, trading_preferences: { default_execution: tradingMode, position_sizing: "fixed", risk_preset: riskPreset } }).eq("id", user!.id);
    } else if (step === 7) {
      const { data: p } = await sb.from("profiles").select("notification_settings").eq("id", user!.id).single();
      await sb.from("profiles").update({
        notification_settings: { ...(p?.notification_settings ?? {}), email: emailAlerts },
        onboarding_step: next,
      }).eq("id", user!.id);
    } else {
      await sb.from("profiles").update({ onboarding_step: next }).eq("id", user!.id);
    }

    if (next >= STEPS.length) return router.push("/dashboard");
    setStep(next);
  }

  async function sendDemo() {
    setTestResult("Sending…");
    try {
      const res = await fetch(webhookUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...DEMO_ALERT, entry: DEMO_ALERT.entry + Math.random() }) });
      const j = await res.json();
      if (res.ok) { setTestResult("✓ Demo signal received — it's on your Dashboard now."); setDemoSent(true); setLastAlert(new Date().toISOString()); }
      else setTestResult(`✗ ${j.error}`);
    } catch (e) { setTestResult(`✗ ${(e as Error).message}`); }
  }

  const Choice = ({ selected, onClick, title, desc }: { selected: boolean; onClick: () => void; title: string; desc: string }) => (
    <button type="button" onClick={onClick} className={`toggle-card ${selected ? "toggle-card-on" : ""}`}>
      <div className="flex items-center gap-2">
        <span className={`h-4 w-4 rounded-full border-2 shrink-0 ${selected ? "border-intel bg-intel" : "border-line"}`} />
        <span className={`font-semibold ${selected ? "text-intel" : ""}`}>{title}</span>
      </div>
      <p className="help-text mt-1 ml-6">{desc}</p>
    </button>
  );

  return (
    <div className="max-w-2xl">
      {/* progress */}
      <div className="flex gap-1 mb-2">
        {STEPS.map((s, i) => <div key={s} className={`h-1.5 flex-1 rounded ${i <= step ? "bg-intel" : "bg-line"}`} title={s} />)}
      </div>
      <div className="flex justify-between text-xs text-muted mb-8">
        <span>Step {step + 1} of {STEPS.length}</span>
        <span>{STEPS[step]}</span>
      </div>

      {step === 0 && (
        <div className="card hud-frame dotgrid p-8">
          <h1 className="hud-title text-3xl">Welcome to Mission Control</h1>
          <p className="help-text mt-4">Here&apos;s how it works, start to finish:</p>
          <div className="space-y-3 mt-4">
            {[
              ["📡", "Your TradingView alerts arrive here through your private webhook — any market, any strategy."],
              ["🛡️", "Every alert is checked against your risk rules and enriched with market context (news, economic events, liquidity)."],
              ["💡", "Luna explains each setup in plain English with a transparent A–F score."],
              ["🔔", "You get notified, then decide: approve, paper trade, delay, or reject. Nothing trades without you."],
              ["📒", "Every decision is logged so you can review your performance honestly."],
            ].map(([icon, text]) => (
              <div key={text} className="flex gap-3 items-start">
                <span className="text-xl">{icon}</span>
                <p className="text-sm">{text}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted mt-6">Setup takes about 3 minutes. You can change everything later in Profile &amp; Settings.</p>
        </div>
      )}

      {step === 1 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">Which markets do you trade?</h1>
          <p className="help-text mb-5">Pick everything you use — each market gets its own signal engine.</p>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {[["futures", "Futures", "NQ, ES, CL…"], ["stocks", "Stocks", "Shares & ETFs"], ["options", "Options", "Calls & puts"], ["crypto", "Crypto", "BTC, ETH…"], ["forex", "Forex", "EUR/USD…"]].map(([id, name, sub]) => {
              const on = markets.includes(id);
              return (
                <button key={id} type="button"
                  onClick={() => setMarkets((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id])}
                  className={`toggle-card text-center relative ${on ? "toggle-card-on" : ""}`}>
                  {on && <span className="absolute top-2 right-2 text-intel font-bold">✓</span>}
                  <div className={`font-semibold ${on ? "text-intel" : ""}`}>{name}</div>
                  <div className="text-xs text-muted mt-1">{sub}</div>
                </button>
              );
            })}
          </div>
          {markets.length === 0 && <p className="text-xs text-amber mt-3">Select at least one market to continue.</p>}
        </div>
      )}

      {step === 2 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">How do you want to trade?</h1>
          <p className="help-text mb-5">Paper trading is always available. Live execution requires the safety checklist and admin approval — you can work toward it anytime.</p>
          <div className="space-y-3">
            <Choice selected={tradingMode === "signals"} onClick={() => setTradingMode("signals")} title="Signal alerts only" desc="Get scored, explained alerts. No orders anywhere — you trade manually on your own platform." />
            <Choice selected={tradingMode === "paper"} onClick={() => setTradingMode("paper")} title="Paper trading (recommended to start)" desc="One-tap simulated fills with realistic slippage. Prove the workflow risk-free." />
            <Choice selected={tradingMode === "approval"} onClick={() => setTradingMode("approval")} title="Approval before live trade" desc="Prepare live orders but keep the approval-only safety on — every order needs your explicit confirmation." />
            <Choice selected={tradingMode === "live"} onClick={() => setTradingMode("live")} title="Live execution with safety rules" desc="Route approved trades to your broker. Requires terms acknowledgment, a connected broker, and admin approval." />
          </div>
        </div>
      )}

      {step === 3 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">How strict should signal filtering be?</h1>
          <p className="help-text mb-5">This controls what reaches you. Hard limits (daily loss, kill switch) always apply regardless.</p>
          <div className="space-y-3">
            <Choice selected={mode === "signal_only"} onClick={() => setMode("signal_only")} title="Signal Only" desc="Everything gets through with warnings shown. No extra data calls — the lightest mode." />
            <Choice selected={mode === "balanced"} onClick={() => setMode("balanced")} title="Balanced (recommended)" desc="Filters duplicates, applies your basic risk rules, warns near major news. Most valid alerts pass." />
            <Choice selected={mode === "strict"} onClick={() => setMode("strict")} title="Strict" desc="Blocks news windows, weak liquidity, earnings risk, and anything violating your rules. Only clean setups reach you." />
            <Choice selected={mode === "luna_review"} onClick={() => setMode("luna_review")} title="Luna Review" desc="Full market context plus an AI briefing on every signal before you decide." />
            <Choice selected={mode === "custom"} onClick={() => setMode("custom")} title="Custom" desc="Build your own rule set with individual toggles in Risk Rules." />
          </div>
        </div>
      )}

      {step === 4 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">Connect TradingView</h1>
          <div className="card p-3 mb-4 flex items-center gap-2">
            <span className={lastAlert ? "chip-secure" : "chip-warn"}>{lastAlert ? "Connected" : "Not tested yet"}</span>
            {lastAlert && <span className="text-xs text-muted">Last alert {new Date(lastAlert).toLocaleString()}</span>}
          </div>
          <div className="card p-5">
            <div className="label mb-1">Your private webhook URL</div>
            <div className="flex gap-2">
              <code className="input font-mono text-xs overflow-x-auto whitespace-nowrap">{webhookUrl}</code>
              <button className="btn-neutral shrink-0" onClick={() => navigator.clipboard.writeText(webhookUrl)}>Copy</button>
            </div>
            <ol className="help-text mt-4 space-y-1.5 list-decimal list-inside">
              <li>In TradingView, create an alert on your strategy.</li>
              <li>Under Notifications, enable <span className="text-ink">Webhook URL</span> and paste the URL above.</li>
              <li>Paste a JSON template into the Message box (templates on the TradingView page).</li>
            </ol>
            <div className="flex items-center gap-3 mt-4">
              <button className="btn-intel" onClick={sendDemo} disabled={!webhookUrl}>Send test alert</button>
              {testResult && <span className="text-sm">{testResult}</span>}
            </div>
          </div>
        </div>
      )}

      {step === 5 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">Connect a broker</h1>
          <p className="help-text mb-5">
            Optional right now — <span className="text-ink font-medium">paper trading needs no broker</span> and is already active.
            Based on your markets ({markets.join(", ") || "none selected"}), you can connect
            {markets.includes("stocks") || markets.includes("crypto") ? " Alpaca" : ""}
            {markets.includes("futures") ? (markets.includes("stocks") || markets.includes("crypto") ? " or the NinjaTrader 8 bridge" : " the NinjaTrader 8 bridge") : ""}.
          </p>
          <Link href="/brokers" className="btn-neutral">Open Brokers</Link>
          <p className="text-xs text-muted mt-3">You can come back — onboarding progress is saved.</p>
        </div>
      )}

      {step === 6 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">Choose a risk preset</h1>
          <p className="help-text mb-5">These set your daily guardrails. Every value can be fine-tuned later in Risk Rules.</p>
          <div className="space-y-3">
            <Choice selected={riskPreset === "conservative"} onClick={() => setRiskPreset("conservative")} title="Conservative" desc="3 trades/day · $250 max daily loss · $100 max risk per trade · 30-min cooldown after a loss" />
            <Choice selected={riskPreset === "balanced"} onClick={() => setRiskPreset("balanced")} title="Balanced" desc="5 trades/day · $500 max daily loss · $200 max risk per trade · 15-min cooldown" />
            <Choice selected={riskPreset === "aggressive"} onClick={() => setRiskPreset("aggressive")} title="Aggressive" desc="10 trades/day · $1,000 max daily loss · $400 max risk per trade · 10-min cooldown" />
            <Choice selected={riskPreset === "custom"} onClick={() => setRiskPreset("custom")} title="Custom" desc="Keep current values — set everything yourself in Risk Rules." />
          </div>
        </div>
      )}

      {step === 7 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">Notifications</h1>
          <p className="help-text mb-5">Signals are time-sensitive — pick how you want to hear about them.</p>
          <div className="space-y-3">
            <div className="card p-4 flex items-center justify-between">
              <div><div className="font-semibold">In-app alerts</div><p className="help-text">Always on — every signal and trade update appears in your dashboard feed.</p></div>
              <span className="chip-secure">On</span>
            </div>
            <div className="card p-4 flex items-center justify-between gap-4">
              <div><div className="font-semibold">Browser push</div><p className="help-text">Get notified even when the tab is closed. Best for approve/reject speed.</p></div>
              {push === "subscribed"
                ? <span className="chip-secure">Enabled</span>
                : <button className="btn-intel" disabled={push === "denied" || push === "unsupported"}
                    onClick={async () => { try { setPush(await subscribePush()); } catch (e) { alert((e as Error).message); } }}>
                    {push === "denied" ? "Blocked in browser" : "Enable"}
                  </button>}
            </div>
            <div className="card p-4 flex items-center justify-between gap-4">
              <div><div className="font-semibold">Email alerts</div><p className="help-text">Approval requests and broker failures by email. Slower — use as backup.</p></div>
              <button className={emailAlerts ? "chip-secure" : "chip-ghost"} onClick={() => setEmailAlerts(!emailAlerts)}>{emailAlerts ? "On" : "Off"}</button>
            </div>
            <div className="card p-4 flex items-center justify-between">
              <div><div className="font-semibold">Mobile push</div><p className="help-text">Coming with the mobile app.</p></div>
              <span className="chip-ghost">Soon</span>
            </div>
          </div>
        </div>
      )}

      {step === 8 && (
        <div>
          <h1 className="text-2xl font-bold mb-2">See it in action</h1>
          <p className="help-text mb-5">Send a demo NQ signal through your real pipeline — webhook, risk checks, scoring, Luna, notification — and watch it land on your dashboard.</p>
          <div className="card hud-frame p-6 text-center">
            <button className="btn-primary text-base px-8 py-3" onClick={sendDemo}>🚀 Send Demo Signal</button>
            {testResult && <p className="text-sm mt-4">{testResult}</p>}
            {demoSent && <Link href="/dashboard" className="btn-neutral mt-4 inline-flex">View it on Dashboard</Link>}
          </div>
        </div>
      )}

      {step === 9 && (
        <div className="card hud-frame dotgrid p-8 text-center">
          <div className="text-4xl mb-3">🎯</div>
          <h1 className="hud-title text-3xl">You&apos;re ready.</h1>
          <p className="help-text mt-3 max-w-md mx-auto">
            Signals will appear on your Dashboard the moment TradingView fires. Start in paper mode,
            build a track record, and enable live trading whenever you&apos;re ready — the checklist is
            waiting under Live Trading.
          </p>
        </div>
      )}

      <div className="flex gap-3 mt-8">
        {step > 0 && <button className="btn-neutral" onClick={() => setStep(step - 1)}>Back</button>}
        {(step === 4 || step === 5 || step === 8) && (
          <button className="btn-neutral ml-auto" onClick={saveAndNext}>Skip for now</button>
        )}
        <button className={`btn-primary ${step === 4 || step === 5 || step === 8 ? "" : "ml-auto"}`} onClick={saveAndNext}
          disabled={step === 1 && markets.length === 0}>
          {step === STEPS.length - 1 ? "Go to Dashboard" : "Continue"}
        </button>
      </div>
    </div>
  );
}
