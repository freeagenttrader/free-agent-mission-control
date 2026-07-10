"use client";
import { useState } from "react";
import { callFn, supabase } from "@/lib/supabase";

export interface WizardBroker {
  id: string; name: string; markets: string[]; ready: boolean;
  difficulty: "Easy" | "Moderate" | "Advanced";
  security: string;
  fields: { key: string; label: string; help?: string }[];
  steps: string[];
}

/** Multi-step broker setup modal. Handles paper, key-based (Alpaca/Tradovate),
 *  bridge (NT8), and prepare-only (TradeStation/IBKR/crypto) flows. */
export default function BrokerWizard({ broker, onClose, onDone }: {
  broker: WizardBroker; onClose: () => void; onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [env, setEnv] = useState<"paper" | "live">("paper");
  const [assetClasses, setAssetClasses] = useState<string[]>(broker.markets);
  const [paperBalance, setPaperBalance] = useState(100000);
  const [slippage, setSlippage] = useState(0.02);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string; bridgeToken?: string } | null>(null);

  const isPaper = broker.id === "paper";
  const isBridge = broker.id === "ninjatrader";

  // step model per broker type
  const steps: { title: string; body: React.ReactNode }[] = [];

  if (isPaper) {
    steps.push(
      { title: "Enable paper trading", body: <p className="help-text">The simulator fills approved signals instantly at realistic prices. No credentials needed — it&apos;s always available.</p> },
      { title: "Starting balance", body: (
        <div><label className="label">Starting balance ($)</label>
          <input type="number" className="input mt-1 font-mono !w-40" value={paperBalance} onChange={(e) => setPaperBalance(Number(e.target.value))} /></div>
      ) },
      { title: "Simulated slippage", body: (
        <div><label className="label">Slippage per fill (%)</label>
          <input type="number" step="0.01" className="input mt-1 font-mono !w-40" value={slippage} onChange={(e) => setSlippage(Number(e.target.value))} />
          <p className="help-text mt-1">Models real-world fill cost so paper results stay honest. 0.02% is typical for liquid markets.</p></div>
      ) },
    );
  } else {
    steps.push({ title: "Overview", body: (
      <div>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {broker.markets.map((m) => <span key={m} className="chip-classified">{m}</span>)}
          <span className="chip-ghost ml-auto">{broker.difficulty} setup</span>
        </div>
        <ol className="help-text list-decimal list-inside space-y-1.5">{broker.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <p className="text-xs text-muted mt-3">🔒 {broker.security}</p>
      </div>
    ) });
    if (broker.fields.length) {
      steps.push({ title: "Credentials", body: (
        <div className="space-y-3">
          {broker.ready && (
            <div>
              <label className="label">Environment</label>
              <div className="flex gap-2 mt-1">
                {(["paper", "live"] as const).map((e) => (
                  <button key={e} onClick={() => setEnv(e)} className={`matrix-chip ${env === e ? "matrix-on" : "matrix-off"}`}>{e}</button>
                ))}
              </div>
              {env === "live" && <p className="text-xs text-amber mt-1">Live keys route real orders once your Live Trading checklist is complete. Start with paper.</p>}
            </div>
          )}
          {broker.fields.map((f) => (
            <div key={f.key}>
              <label className="label">{f.label}</label>
              <input type="password" className="input mt-1" value={creds[f.key] ?? ""} onChange={(e) => setCreds({ ...creds, [f.key]: e.target.value })} />
              {f.help && <p className="text-xs text-muted mt-1">{f.help}</p>}
            </div>
          ))}
        </div>
      ) });
    }
    if (isBridge) {
      steps.push({ title: "Install & start the bridge", body: (
        <ol className="help-text list-decimal list-inside space-y-1.5">
          <li>Save your bridge token (shown after you connect).</li>
          <li>NT8 → NinjaScript Editor → AddOns → New → paste <code className="font-mono text-intel">ninjatrader/FreeAgentBridge.cs</code> → compile (F5).</li>
          <li>Restart NT8 → Control Center → New → Free Agent Bridge.</li>
          <li>Paste the bridge URL + token, pick your NT8 account, click Start Bridge.</li>
        </ol>
      ) });
    }
  }
  steps.push({ title: "Default markets", body: (
    <div>
      <label className="label">Use as default broker for</label>
      <div className="flex flex-wrap gap-2 mt-1">
        {broker.markets.map((ac) => (
          <button key={ac} onClick={() => setAssetClasses((p) => p.includes(ac) ? p.filter((x) => x !== ac) : [...p, ac])}
            className={`matrix-chip ${assetClasses.includes(ac) ? "matrix-on" : "matrix-off"}`}>{ac}</button>
        ))}
      </div>
    </div>
  ) });

  const last = step === steps.length - 1;

  async function finish() {
    setBusy(true);
    try {
      const r = await callFn<{ ok: boolean; error?: string; bridge_token?: string }>("trade-decision", {
        action: "broker_connect", broker: broker.id, environment: isPaper ? "paper" : env,
        credentials: creds, asset_classes: assetClasses,
      });
      if (isPaper) {
        const { data: { user } } = await supabase().auth.getUser();
        await supabase().from("profiles").update({ paper_balance: paperBalance }).eq("id", user!.id);
      }
      const msg = broker.ready
        ? (r.ok ? `${broker.name} connected successfully.` : `Couldn't connect: ${r.error}`)
        : `Credentials saved (encrypted). ${broker.name} activates automatically when the adapter ships.`;
      setResult({ ok: r.ok || !broker.ready, msg, bridgeToken: r.bridge_token });
      onDone();
    } catch (e) {
      setResult({ ok: false, msg: (e as Error).message });
    }
    setBusy(false);
  }

  return (
    <div className="fixed inset-0 z-50 bg-void/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card hud-frame w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 mb-1">
          <h3 className="text-lg font-bold">Set up {broker.name}</h3>
          <button className="ml-auto text-muted hover:text-ink text-xl leading-none" onClick={onClose}>×</button>
        </div>

        {!result ? (
          <>
            {/* progress */}
            <div className="flex gap-1 my-4">
              {steps.map((_, i) => <div key={i} className={`h-1 flex-1 rounded ${i <= step ? "bg-intel" : "bg-line"}`} />)}
            </div>
            <div className="text-xs text-muted mb-3">Step {step + 1} of {steps.length} · {steps[step].title}</div>
            <div className="min-h-32">{steps[step].body}</div>

            <div className="flex gap-2 mt-6">
              {step > 0 && <button className="btn-neutral" onClick={() => setStep(step - 1)}>Back</button>}
              {!last ? (
                <button className="btn-primary ml-auto" onClick={() => setStep(step + 1)}>Continue</button>
              ) : (
                <button className="btn-primary ml-auto" disabled={busy} onClick={finish}>
                  {busy ? "Saving…" : broker.ready ? "Connect & Test" : "Save credentials"}
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="mt-4">
            <div className={`text-3xl mb-2`}>{result.ok ? "✅" : "⚠️"}</div>
            <p className="text-sm">{result.msg}</p>
            {result.bridgeToken && (
              <div className="card p-3 mt-3 border-mission/40">
                <div className="label mb-1">Your NT8 bridge token</div>
                <code className="font-mono text-xs break-all text-intel">{result.bridgeToken}</code>
                <p className="help-text mt-2">Bridge URL: {process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/nt8-bridge</p>
              </div>
            )}
            <button className="btn-primary mt-4 w-full" onClick={onClose}>Done</button>
          </div>
        )}
      </div>
    </div>
  );
}
