"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const MODES = [
  { id: "signal_only", name: "Signal Only", desc: "Every alert comes through with warnings shown. No extra data calls — the lightest mode." },
  { id: "balanced", name: "Balanced", desc: "Dedupes, applies your basic risk rules, warns around major news. Most valid alerts pass." },
  { id: "strict", name: "Strict", desc: "Requires multiple confirmations. Blocks news windows, weak liquidity, earnings danger, rule violations." },
  { id: "luna_review", name: "Luna Review", desc: "Full market context plus an AI briefing on every signal before you decide." },
  { id: "custom", name: "Custom", desc: "Your own rule set from the toggles below." },
];

interface Rules {
  max_trades_per_day: number; max_trades_per_strategy: number; max_daily_loss: number;
  max_risk_per_trade: number; max_position_size: number; cooldown_after_loss_min: number;
  block_duplicates: boolean; block_news_window: boolean; news_window_before_min: number;
  news_window_after_min: number; avoid_earnings: boolean; avoid_low_volume_options: boolean;
  max_bid_ask_spread_pct: number; require_trend_alignment: boolean; require_volume_confirmation: boolean;
  approval_only: boolean; require_second_confirmation: boolean;
}

const PRESETS: Record<string, Partial<Rules>> = {
  conservative: { max_trades_per_day: 3, max_trades_per_strategy: 2, max_daily_loss: 250, max_risk_per_trade: 100, max_position_size: 1, cooldown_after_loss_min: 30, block_news_window: true, avoid_earnings: true, require_trend_alignment: true, require_second_confirmation: true },
  balanced: { max_trades_per_day: 5, max_trades_per_strategy: 3, max_daily_loss: 500, max_risk_per_trade: 200, max_position_size: 2, cooldown_after_loss_min: 15, block_news_window: true, avoid_earnings: true, require_trend_alignment: false, require_second_confirmation: true },
  aggressive: { max_trades_per_day: 10, max_trades_per_strategy: 5, max_daily_loss: 1000, max_risk_per_trade: 400, max_position_size: 5, cooldown_after_loss_min: 10, block_news_window: false, avoid_earnings: false, require_trend_alignment: false, require_second_confirmation: false },
};

const DEFAULTS: Partial<Rules> = { ...PRESETS.balanced, max_bid_ask_spread_pct: 10, news_window_before_min: 30, news_window_after_min: 15, avoid_low_volume_options: true, block_duplicates: true, require_volume_confirmation: false, approval_only: true };

export default function RiskRules() {
  const [mode, setMode] = useState("balanced");
  const [savedMode, setSavedMode] = useState("balanced");
  const [rules, setRules] = useState<Rules | null>(null);
  const [savedRules, setSavedRules] = useState<Rules | null>(null);
  const [strategies, setStrategies] = useState<{ id: string; name: string; asset_class: string; active: boolean }[]>([]);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;
    const [{ data: p }, { data: r }, { data: s }] = await Promise.all([
      sb.from("profiles").select("default_mode").eq("id", user.id).single(),
      sb.from("risk_rules").select("*").eq("user_id", user.id).single(),
      sb.from("strategies").select("id,name,asset_class,active").eq("user_id", user.id).order("created_at"),
    ]);
    if (p) { setMode(p.default_mode); setSavedMode(p.default_mode); }
    setRules(r as Rules); setSavedRules(r as Rules);
    setLastSaved((r as { updated_at?: string })?.updated_at ?? null);
    setStrategies(s ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const dirty = rules && savedRules && (JSON.stringify(rules) !== JSON.stringify(savedRules) || mode !== savedMode);

  function applyPreset(name: string) {
    if (!rules) return;
    if (name === "custom") return;
    setRules({ ...rules, ...PRESETS[name] } as Rules);
  }

  function resetDefaults() {
    if (!rules) return;
    setRules({ ...rules, ...DEFAULTS } as Rules);
    setMode("balanced");
  }

  async function saveAll() {
    if (!rules) return;
    setBusy(true);
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    const now = new Date().toISOString();
    const [{ error: e1 }, { error: e2 }] = await Promise.all([
      sb.from("risk_rules").update({ ...rules, updated_at: now }).eq("user_id", user!.id),
      sb.from("profiles").update({ default_mode: mode }).eq("id", user!.id),
    ]);
    setBusy(false);
    if (e1 || e2) { setToast(`✗ ${(e1 || e2)!.message}`); return; }
    setSavedRules(rules); setSavedMode(mode); setLastSaved(now);
    setToast("Saved ✓");
    setTimeout(() => setToast(""), 2000);
  }

  async function toggleStrategy(id: string, active: boolean) {
    await supabase().from("strategies").update({ active }).eq("id", id);
    load();
  }

  if (!rules) return <div className="text-muted text-sm animate-pulse">Loading your risk rules…</div>;

  const set = (patch: Partial<Rules>) => setRules({ ...rules, ...patch } as Rules);

  const NumField = ({ label, k, step = 1, help }: { label: string; k: keyof Rules; step?: number; help?: string }) => (
    <div>
      <label className="label">{label}</label>
      <input type="number" step={step} className="input mt-1 font-mono" value={rules[k] as number}
        onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<Rules>)} />
      {help && <p className="text-xs text-muted mt-1">{help}</p>}
    </div>
  );
  const Toggle = ({ label, k, desc }: { label: string; k: keyof Rules; desc?: string }) => (
    <button type="button" onClick={() => set({ [k]: !rules[k] } as Partial<Rules>)}
      className={`toggle-card ${rules[k] ? "toggle-card-on" : ""}`}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{label}</span>
        <span className={rules[k] ? "chip-secure" : "chip-ghost"}>{rules[k] ? "On" : "Off"}</span>
      </div>
      {desc && <p className="text-muted text-xs mt-1">{desc}</p>}
    </button>
  );

  return (
    <div className="space-y-8 pb-24 md:pb-8">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="font-bold text-2xl">Risk Rules</h1>
          <p className="help-text">Your guardrails. Hard limits are enforced server-side on every order — paper or live.</p>
        </div>
        <span className="ml-auto text-xs text-muted">{lastSaved ? `Last saved ${new Date(lastSaved).toLocaleString()}` : "Not saved yet"}</span>
      </div>

      {/* presets */}
      <section>
        <div className="section-label mb-3">Quick presets</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[["conservative", "Conservative", "3/day · $250 cap · $100/trade"], ["balanced", "Balanced", "5/day · $500 cap · $200/trade"], ["aggressive", "Aggressive", "10/day · $1,000 cap · $400/trade"], ["custom", "Custom", "Fine-tune everything below"]].map(([id, name, sub]) => (
            <button key={id} type="button" onClick={() => applyPreset(id)} className="toggle-card text-center">
              <div className="font-semibold">{name}</div>
              <div className="text-xs text-muted mt-1">{sub}</div>
            </button>
          ))}
        </div>
      </section>

      {/* alert mode */}
      <section>
        <div className="section-label mb-3">Alert mode</div>
        <div className="grid md:grid-cols-5 gap-3">
          {MODES.map((m) => (
            <button key={m.id} type="button" onClick={() => setMode(m.id)}
              className={`toggle-card ${mode === m.id ? "toggle-card-on" : ""}`}>
              <div className="font-bold text-sm">{m.name}</div>
              <p className="text-muted text-xs mt-1">{m.desc}</p>
            </button>
          ))}
        </div>
      </section>

      {/* daily & trade limits */}
      <section>
        <div className="section-label mb-3">Daily & trade limits</div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          <NumField label="Max trades / day" k="max_trades_per_day" help="Blocks new signals once hit." />
          <NumField label="Max trades / strategy" k="max_trades_per_strategy" help="Per-strategy cap for the day." />
          <NumField label="Max daily loss ($)" k="max_daily_loss" help="Blocks all trading when reached." />
          <NumField label="Max risk / trade ($)" k="max_risk_per_trade" help="Signals risking more are blocked." />
          <NumField label="Max position size" k="max_position_size" help="Contracts / share-lots / lots." />
          <NumField label="Cooldown after loss (min)" k="cooldown_after_loss_min" help="Pause after a losing trade." />
        </div>
      </section>

      {/* news + options filters */}
      <section>
        <div className="section-label mb-3">News & options filters</div>
        <div className="grid md:grid-cols-2 gap-3">
          <Toggle label="Block duplicate alerts" k="block_duplicates" desc="Ignores identical alerts inside a 5-minute window." />
          <Toggle label="Block high-impact news window" k="block_news_window" desc={`${rules.news_window_before_min}m before / ${rules.news_window_after_min}m after. Strict mode blocks; others warn.`} />
          <Toggle label="Avoid earnings day" k="avoid_earnings" desc="Flags stock/options signals within a day of earnings." />
          <Toggle label="Avoid low-volume options" k="avoid_low_volume_options" desc={`Options with spread over ${rules.max_bid_ask_spread_pct}% are flagged.`} />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mt-4">
          <NumField label="News window before (min)" k="news_window_before_min" />
          <NumField label="News window after (min)" k="news_window_after_min" />
          <NumField label="Max bid/ask spread (%)" k="max_bid_ask_spread_pct" step={0.5} />
        </div>
      </section>

      {/* strategy rules */}
      <section>
        <div className="section-label mb-3">Confirmation rules</div>
        <div className="grid md:grid-cols-2 gap-3">
          <Toggle label="Require trend alignment" k="require_trend_alignment" desc="Higher-timeframe trend must agree with the signal direction." />
          <Toggle label="Require volume confirmation" k="require_volume_confirmation" desc="Volume must be at or above average." />
        </div>
      </section>

      {/* live safety */}
      <section>
        <div className="section-label mb-3">Live execution safety</div>
        <div className="grid md:grid-cols-2 gap-3">
          <Toggle label="Approval-only mode" k="approval_only" desc="On = no live orders ever, even with admin approval. Your master safety switch." />
          <Toggle label="Require second confirmation" k="require_second_confirmation" desc="Live orders need an extra hold-to-confirm tap." />
        </div>
      </section>

      {/* strategies */}
      <section>
        <div className="section-label mb-3">Your strategies (auto-created from alerts)</div>
        {strategies.length === 0 && <p className="text-muted text-sm">No strategies yet — they appear automatically when alerts arrive with a strategy name.</p>}
        <div className="space-y-2">
          {strategies.map((s) => (
            <div key={s.id} className="card p-3 flex items-center gap-3">
              <span className="font-semibold text-sm">{s.name}</span>
              <span className="chip-classified">{s.asset_class.toUpperCase()}</span>
              <button onClick={() => toggleStrategy(s.id, !s.active)}
                className={`ml-auto matrix-chip ${s.active ? "matrix-on" : "matrix-off"}`}>
                {s.active ? "Active" : "Paused"}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* sticky save bar */}
      <div className="fixed bottom-16 md:bottom-6 right-4 md:right-8 z-30 flex items-center gap-3">
        {toast && <span className="text-mission text-sm bg-panel border border-mission/40 rounded-lg px-3 py-1.5">{toast}</span>}
        {dirty && <span className="chip-warn">Unsaved changes</span>}
        <button className="btn-neutral" onClick={resetDefaults}>Reset to default</button>
        <button className="btn-primary" disabled={busy || !dirty} onClick={saveAll}>{busy ? "Saving…" : "Save Risk Rules"}</button>
      </div>
    </div>
  );
}
