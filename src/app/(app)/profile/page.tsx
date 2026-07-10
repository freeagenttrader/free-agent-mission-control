"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase, callFn } from "@/lib/supabase";

type Section = "account" | "trading" | "notifications" | "api" | "security";

interface Profile {
  display_name: string | null; email: string; timezone: string; plan_id: string;
  status: string; live_trading_enabled: boolean; enabled_asset_classes: string[];
  default_mode: string; experience_level: string | null; preferred_market: string | null;
  paper_balance: number; notification_settings: Record<string, boolean | number | null>;
  trading_preferences: Record<string, string>;
}

const NOTIF_TOGGLES: [string, string, string][] = [
  ["new_signal", "New signal alerts", "A signal arrived and may need your decision"],
  ["blocked_signal", "Blocked signal alerts", "A signal was stopped by your risk rules"],
  ["trade_updates", "Trade updates", "Paper fills, live orders sent, filled, or rejected"],
  ["broker_failures", "Broker & connection failures", "Broker errors, expired keys, bridge offline"],
  ["news_warnings", "High-impact news warnings", "Major economic events near your open signals"],
  ["daily_summary", "Daily summary", "One evening recap of signals and decisions"],
];

export default function ProfileSettings() {
  const [section, setSection] = useState<Section>("account");
  const [p, setP] = useState<Profile | null>(null);
  const [savedKeys, setSavedKeys] = useState<{ domain: string; provider: string }[]>([]);
  const [brokers, setBrokers] = useState<{ id: string; broker: string; environment: string; status: string }[]>([]);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [activity, setActivity] = useState<{ action: string; actor: string; created_at: string }[]>([]);
  const [killActive, setKillActive] = useState(false);
  const [msg, setMsg] = useState("");
  const [aiProvider, setAiProvider] = useState("mock");
  const [aiKey, setAiKey] = useState("");
  const [mdKey, setMdKey] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const load = useCallback(async () => {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;
    const [{ data: prof }, { data: bc }, { data: hook }, { data: act }, { data: kills }, { data: keys }] = await Promise.all([
      sb.from("profiles").select("*").eq("id", user.id).single(),
      sb.from("broker_connections").select("id,broker,environment,status"),
      sb.from("tradingview_webhooks").select("secret").eq("user_id", user.id).single(),
      sb.from("audit_logs").select("action,actor,created_at").order("created_at", { ascending: false }).limit(15),
      sb.from("kill_switches").select("id").eq("active", true).eq("user_id", user.id),
      sb.from("ai_usage_logs").select("provider").limit(0), // placeholder; masked keys come from audit below
    ]);
    setP(prof as Profile);
    setBrokers(bc ?? []);
    if (hook) setWebhookUrl(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tradingview-webhook/${hook.secret}`);
    setActivity(act ?? []);
    setKillActive((kills ?? []).length > 0);
    void keys;
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save(patch: Partial<Profile>) {
    if (!p) return;
    setP({ ...p, ...patch } as Profile);
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    const { error } = await sb.from("profiles").update(patch).eq("id", user!.id);
    setMsg(error ? `✗ ${error.message}` : "Saved ✓");
    setTimeout(() => setMsg(""), 1500);
  }

  async function saveNotif(key: string, value: boolean | number | null) {
    if (!p) return;
    await save({ notification_settings: { ...p.notification_settings, [key]: value } });
  }

  async function rotateWebhook() {
    if (!confirm("Rotate your webhook secret? Your current TradingView alerts will stop working until you paste the new URL into them.")) return;
    try {
      const r = await callFn<{ secret: string }>("trade-decision", { action: "rotate_webhook" });
      setWebhookUrl(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tradingview-webhook/${r.secret}`);
      setMsg("✓ Webhook rotated — update your TradingView alerts");
    } catch (e) { setMsg(`✗ ${(e as Error).message}`); }
  }

  async function saveApiKey(domain: string, provider: string, key: string) {
    if (!key) return setMsg("✗ Enter a key first");
    try {
      await callFn("trade-decision", { action: "provider_key_save", domain, provider, api_key: key });
      setMsg(`✓ ${provider} key saved (encrypted)`);
      setSavedKeys((s) => [...s.filter((k) => !(k.domain === domain && k.provider === provider)), { domain, provider }]);
      if (domain === "ai") setAiKey(""); else setMdKey("");
    } catch (e) { setMsg(`✗ ${(e as Error).message}`); }
  }

  async function toggleKill() {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    if (killActive) {
      await sb.from("kill_switches").update({ active: false, deactivated_at: new Date().toISOString() }).eq("user_id", user!.id).eq("active", true);
    } else {
      if (!confirm("Activate your kill switch? All live routing stops immediately until you release it.")) return;
      await sb.from("kill_switches").insert({ scope: "user", user_id: user!.id, reason: "manual via settings", activated_by: user!.id });
    }
    setKillActive(!killActive);
  }

  async function changePassword() {
    if (newPassword.length < 8) return setMsg("✗ Password must be at least 8 characters");
    const { error } = await supabase().auth.updateUser({ password: newPassword });
    setMsg(error ? `✗ ${error.message}` : "✓ Password updated");
    setNewPassword("");
  }

  async function resetPaper() {
    if (!confirm("Reset your paper account? This deletes ALL paper trade history. Your performance stats will start fresh.")) return;
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    await sb.from("paper_trades").delete().eq("user_id", user!.id);
    setMsg("✓ Paper account reset");
  }

  async function testNotification() {
    try {
      await callFn("trade-decision", { action: "test_notification" });
      setMsg("✓ Test notification sent — check the bell / your browser");
    } catch (e) { setMsg(`✗ ${(e as Error).message}`); }
  }

  if (!p) return <div className="text-sm text-muted animate-pulse">Loading settings…</div>;

  const SECTIONS: [Section, string][] = [
    ["account", "Account"], ["trading", "Trading Preferences"], ["notifications", "Notifications"],
    ["api", "AI & Data"], ["security", "Security"],
  ];

  const Toggle = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
    <button onClick={onClick} className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${on ? "bg-mission/70" : "bg-line"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-ink transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold">Profile &amp; Settings</h1>
        {msg && <span className="text-sm text-mission">{msg}</span>}
      </div>

      <div className="flex gap-2 overflow-x-auto">
        {SECTIONS.map(([id, label]) => (
          <button key={id} onClick={() => setSection(id)} className={`matrix-chip ${section === id ? "matrix-on" : "matrix-off"}`}>{label}</button>
        ))}
      </div>

      {/* ------------------------------------------------------- account ---- */}
      {section === "account" && (
        <div className="space-y-4 max-w-xl">
          <div className="card p-5 space-y-4">
            <div>
              <label className="label">Display name / callsign</label>
              <input className="input mt-1" value={p.display_name ?? ""} placeholder="e.g. Trading Wizard"
                onChange={(e) => setP({ ...p, display_name: e.target.value })}
                onBlur={() => save({ display_name: p.display_name })} />
            </div>
            <div>
              <label className="label">Email</label>
              <input className="input mt-1 opacity-60" value={p.email} disabled />
            </div>
            <div>
              <label className="label">Time zone</label>
              <select className="input mt-1" value={p.timezone} onChange={(e) => save({ timezone: e.target.value })}>
                {["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Tokyo", "Australia/Sydney"].map((tz) => <option key={tz}>{tz}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Trading experience</label>
              <select className="input mt-1" value={p.experience_level ?? "intermediate"} onChange={(e) => save({ experience_level: e.target.value })}>
                <option value="beginner">Beginner — under 1 year</option>
                <option value="intermediate">Intermediate — 1 to 5 years</option>
                <option value="advanced">Advanced — 5+ years</option>
              </select>
            </div>
            <div>
              <label className="label">Preferred market</label>
              <select className="input mt-1" value={p.preferred_market ?? ""} onChange={(e) => save({ preferred_market: (e.target.value || null) as Profile["preferred_market"] })}>
                <option value="">No preference</option>
                {["futures", "stocks", "options", "crypto", "forex"].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </div>
          <div className="card p-5">
            <div className="label mb-3">Account status</div>
            <div className="flex flex-wrap gap-2">
              <span className="chip-secure">Status: {p.status}</span>
              <span className="chip-classified">Plan: {p.plan_id}</span>
              <span className={p.live_trading_enabled ? "chip-secure" : "chip-ghost"}>Live trading: {p.live_trading_enabled ? "enabled" : "not enabled"}</span>
            </div>
            {!p.live_trading_enabled && <p className="help-text mt-3">Want live execution? Complete the checklist under <Link href="/live-access" className="text-intel">Live Trading</Link>.</p>}
          </div>
        </div>
      )}

      {/* ------------------------------------------------------- trading ---- */}
      {section === "trading" && (
        <div className="space-y-4 max-w-xl">
          <div className="card p-5">
            <div className="label mb-3">Markets you trade</div>
            <div className="flex flex-wrap gap-2">
              {["futures", "stocks", "options", "crypto", "forex"].map((m) => {
                const on = p.enabled_asset_classes?.includes(m);
                return (
                  <button key={m} className={`matrix-chip ${on ? "matrix-on" : "matrix-off"}`}
                    onClick={() => save({ enabled_asset_classes: on ? p.enabled_asset_classes.filter((x) => x !== m) : [...(p.enabled_asset_classes ?? []), m] })}>
                    {m}
                  </button>
                );
              })}
            </div>
            <p className="help-text mt-2">Note: live execution per market also requires admin enablement.</p>
          </div>
          <div className="card p-5 space-y-4">
            <div>
              <label className="label">Default alert strictness</label>
              <select className="input mt-1" value={p.default_mode} onChange={(e) => save({ default_mode: e.target.value })}>
                <option value="signal_only">Signal Only — everything, warnings shown</option>
                <option value="balanced">Balanced — sensible filtering (recommended)</option>
                <option value="strict">Strict — only clean, multi-confirmed setups</option>
                <option value="luna_review">Luna Review — AI briefing on every signal</option>
                <option value="custom">Custom — your own toggles in Risk Rules</option>
              </select>
            </div>
            <div>
              <label className="label">Default execution mode</label>
              <select className="input mt-1" value={p.trading_preferences?.default_execution ?? "paper"}
                onChange={(e) => save({ trading_preferences: { ...p.trading_preferences, default_execution: e.target.value } })}>
                <option value="signals">Signal alerts only</option>
                <option value="paper">Paper trade</option>
                <option value="approval">Approval required before live</option>
                <option value="live">Live when allowed</option>
              </select>
            </div>
            <div>
              <label className="label">Position sizing preference</label>
              <select className="input mt-1" value={p.trading_preferences?.position_sizing ?? "fixed"}
                onChange={(e) => save({ trading_preferences: { ...p.trading_preferences, position_sizing: e.target.value } })}>
                <option value="fixed">Fixed size from the alert</option>
                <option value="risk_based">Risk-based (size to max risk per trade)</option>
              </select>
            </div>
            <p className="help-text">Max risk per trade, daily loss limits, cooldowns, and filters live in <Link href="/strategies" className="text-intel">Risk Rules</Link>. Default broker per market is set in <Link href="/brokers" className="text-intel">Brokers</Link>.</p>
          </div>
          <div className="card p-5">
            <div className="label mb-2">Paper account</div>
            <div className="flex items-end gap-3">
              <div>
                <label className="label">Starting balance ($)</label>
                <input type="number" className="input mt-1 !w-36 font-mono" value={p.paper_balance}
                  onChange={(e) => setP({ ...p, paper_balance: Number(e.target.value) })}
                  onBlur={() => save({ paper_balance: p.paper_balance })} />
              </div>
              <button className="btn-reject" onClick={resetPaper}>Reset paper account</button>
            </div>
          </div>
        </div>
      )}

      {/* -------------------------------------------------- notifications --- */}
      {section === "notifications" && (
        <div className="space-y-4 max-w-xl">
          <div className="card p-5 space-y-4">
            <div className="label">Channels</div>
            <div className="flex items-center justify-between gap-4">
              <div><div className="font-medium text-sm">In-app</div><p className="help-text">Dashboard feed and badge</p></div>
              <Toggle on={p.notification_settings?.in_app !== false} onClick={() => saveNotif("in_app", !(p.notification_settings?.in_app !== false))} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div><div className="font-medium text-sm">Browser push</div><p className="help-text">Works when the tab is closed (enable via the 🔔 in the top bar)</p></div>
              <Toggle on={p.notification_settings?.push !== false} onClick={() => saveNotif("push", !(p.notification_settings?.push !== false))} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div><div className="font-medium text-sm">Email</div><p className="help-text">Approval requests &amp; failures (requires email provider configured)</p></div>
              <Toggle on={p.notification_settings?.email === true} onClick={() => saveNotif("email", !(p.notification_settings?.email === true))} />
            </div>
            <div className="flex items-center justify-between gap-4 opacity-50">
              <div><div className="font-medium text-sm">Mobile push</div><p className="help-text">Coming with the mobile app</p></div>
              <span className="chip-ghost">Soon</span>
            </div>
          </div>

          <div className="card p-5 space-y-4">
            <div className="label">Alert types</div>
            {NOTIF_TOGGLES.map(([key, title, desc]) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <div><div className="font-medium text-sm">{title}</div><p className="help-text">{desc}</p></div>
                <Toggle on={p.notification_settings?.[key] !== false} onClick={() => saveNotif(key, !(p.notification_settings?.[key] !== false))} />
              </div>
            ))}
          </div>

          <div className="card p-5 space-y-4">
            <div className="label">Delivery rules</div>
            <div className="flex items-center justify-between gap-4">
              <div><div className="font-medium text-sm">Urgent-only mode</div><p className="help-text">Push only warnings and critical alerts — no info-level pings</p></div>
              <Toggle on={p.notification_settings?.urgent_only === true} onClick={() => saveNotif("urgent_only", !(p.notification_settings?.urgent_only === true))} />
            </div>
            <div>
              <div className="font-medium text-sm mb-1">Quiet hours (push &amp; email pause; critical alerts still deliver)</div>
              <div className="flex items-center gap-2">
                <select className="input !w-28" value={String(p.notification_settings?.quiet_hours_start ?? "")}
                  onChange={(e) => saveNotif("quiet_hours_start", e.target.value === "" ? null : Number(e.target.value))}>
                  <option value="">Off</option>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}
                </select>
                <span className="text-muted text-sm">to</span>
                <select className="input !w-28" value={String(p.notification_settings?.quiet_hours_end ?? "")}
                  onChange={(e) => saveNotif("quiet_hours_end", e.target.value === "" ? null : Number(e.target.value))}>
                  <option value="">Off</option>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}
                </select>
                <span className="text-muted text-xs">({p.timezone})</span>
              </div>
            </div>
            <div className="pt-2 border-t border-line">
              <button className="btn-neutral" onClick={testNotification}>Send test notification</button>
              <p className="help-text mt-2">Fires a sample alert through in-app, push (if enabled), and email (if configured) so you can confirm delivery.</p>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------ api --- */}
      {section === "api" && (
        <div className="space-y-4 max-w-xl">
          <div className="card p-5">
            <div className="label mb-2">Data plan</div>
            <p className="help-text">
              You&apos;re on the <span className="text-ink font-medium">{p.plan_id}</span> plan.
              {p.plan_id === "operative" || p.plan_id === "command"
                ? " Free Agent data feeds and Luna AI are included."
                : " Demo data is included; bring your own API keys below for live market data and AI, or upgrade for included feeds."}
            </p>
          </div>
          <div className="card p-5 space-y-3">
            <div className="label">Luna AI provider (bring your own key)</div>
            <select className="input" value={aiProvider} onChange={(e) => setAiProvider(e.target.value)}>
              <option value="mock">Demo mode (no key, rule-based summaries)</option>
              <option value="openai">OpenAI</option>
              <option value="claude">Claude (Anthropic)</option>
              <option value="gemini">Gemini (Google)</option>
            </select>
            {aiProvider !== "mock" && (
              <div className="flex gap-2">
                <input type="password" className="input" placeholder={`${aiProvider} API key`} value={aiKey} onChange={(e) => setAiKey(e.target.value)} />
                <button className="btn-intel shrink-0" onClick={() => saveApiKey("ai", aiProvider, aiKey)}>Save key</button>
              </div>
            )}
            {savedKeys.filter((k) => k.domain === "ai").map((k) => <span key={k.provider} className="chip-secure">✓ {k.provider} key saved</span>)}
            <p className="help-text">Keys are encrypted with AES-256 server-side and never visible in your browser again. Your key is used only for your own signals.</p>
          </div>
          <div className="card p-5 space-y-3">
            <div className="label">Market data (bring your own key)</div>
            <div className="flex gap-2">
              <input type="password" className="input" placeholder="Finnhub API key (free tier available)" value={mdKey} onChange={(e) => setMdKey(e.target.value)} />
              <button className="btn-intel shrink-0" onClick={() => saveApiKey("market_data", "finnhub", mdKey)}>Save key</button>
            </div>
            {savedKeys.filter((k) => k.domain === "market_data").map((k) => <span key={k.provider} className="chip-secure">✓ {k.provider} key saved</span>)}
            <p className="help-text">Powers quotes, trend checks, news, earnings, and the economic calendar for your signals.</p>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------- security --- */}
      {section === "security" && (
        <div className="space-y-4 max-w-xl">
          <div className="card p-5">
            <div className="label mb-2">Change password</div>
            <div className="flex gap-2">
              <input type="password" className="input" placeholder="New password (min 8 characters)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              <button className="btn-neutral shrink-0" onClick={changePassword}>Update</button>
            </div>
          </div>

          <div className="card p-5">
            <div className="label mb-2">TradingView webhook</div>
            <code className="block text-xs font-mono text-muted truncate mb-3">{webhookUrl}</code>
            <button className="btn-neutral" onClick={rotateWebhook}>Rotate webhook secret</button>
            <p className="help-text mt-2">Rotating immediately invalidates the old URL. Update every TradingView alert afterward.</p>
          </div>

          <div className="card p-5">
            <div className="label mb-2">Broker connections</div>
            {brokers.length === 0 && <p className="help-text">No brokers connected.</p>}
            {brokers.map((b) => (
              <div key={b.id} className="flex items-center gap-2 mb-2">
                <span className="text-sm font-medium">{b.broker}</span>
                <span className="chip-ghost">{b.environment}</span>
                <span className={b.status === "connected" ? "chip-secure" : "chip-warn"}>{b.status}</span>
                <button className="btn-reject ml-auto !py-1 text-xs"
                  onClick={async () => { if (confirm(`Revoke ${b.broker}? Stored credentials are deleted.`)) { await supabase().from("broker_connections").delete().eq("id", b.id); load(); } }}>
                  Revoke
                </button>
              </div>
            ))}
          </div>

          <div className="card p-5 border-danger/30">
            <div className="label mb-2">Emergency controls</div>
            <div className="flex flex-wrap gap-3">
              <button className={killActive ? "btn-approve" : "btn-reject"} onClick={toggleKill}>
                {killActive ? "Release kill switch" : "Activate kill switch"}
              </button>
              {p.live_trading_enabled && (
                <button className="btn-neutral" onClick={async () => {
                  if (!confirm("Pause live trading for your account? This activates your kill switch; ask your admin to formally disable live access.")) return;
                  const { data: { user } } = await supabase().auth.getUser();
                  await supabase().from("kill_switches").insert({ scope: "user", reason: "self live-disable request", user_id: user!.id, activated_by: user!.id });
                  setKillActive(true);
                  setMsg("✓ Kill switch active — live routing paused");
                }}>Pause live trading</button>
              )}
            </div>
            <p className="help-text mt-2">The kill switch immediately blocks all new live routing for your account. It cannot recall orders already at your broker.</p>
          </div>

          <div className="card p-5">
            <div className="label mb-2">Recent account activity</div>
            <div className="space-y-1 font-mono text-xs text-muted">
              {activity.map((a, i) => (
                <div key={i}>{new Date(a.created_at).toLocaleString()} · [{a.actor}] {a.action}</div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
