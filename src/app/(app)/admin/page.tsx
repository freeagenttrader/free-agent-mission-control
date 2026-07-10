"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase, callFn } from "@/lib/supabase";

interface UserRow { id: string; email: string; role: string; status: string; plan_id: string; live_trading_enabled: boolean; enabled_asset_classes: string[]; created_at: string; terms_accepted_at: string | null; risk_disclosure_accepted_at: string | null; terms_version: string | null; }
interface InviteRow { code: string; plan_id: string | null; max_uses: number; used_count: number; expires_at: string | null; created_at: string; }
interface RiskRow { user_id: string; approval_only: boolean; }
interface ConnRow { user_id: string; broker: string; status: string; environment: string; }
interface KillRow { id: string; scope: string; reason: string | null; active: boolean; created_at: string; user_id: string | null; }

const TABS = ["users", "live", "invites", "usage", "audit", "kill"] as const;
type Tab = typeof TABS[number];
const TAB_LABEL: Record<Tab, string> = { users: "Users", live: "Live Approvals", invites: "Invites", usage: "Usage & Cost", audit: "Audit Log", kill: "Kill Switch" };

export default function Admin() {
  const router = useRouter();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [tab, setTab] = useState<Tab>("users");
  const [audit, setAudit] = useState<{ action: string; actor: string; created_at: string; user_id: string | null }[]>([]);
  const [usage, setUsage] = useState<{ ai: number; aiCost: number; provider: number; cached: number }>({ ai: 0, aiCost: 0, provider: 0, cached: 0 });
  const [kills, setKills] = useState<KillRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [risks, setRisks] = useState<RiskRow[]>([]);
  const [conns, setConns] = useState<ConnRow[]>([]);
  const [lastActivity, setLastActivity] = useState<Record<string, string>>({});
  const [invitePlan, setInvitePlan] = useState("field_agent");
  const [inviteUses, setInviteUses] = useState(1);
  const [msg, setMsg] = useState("");
  const [confirmGlobal, setConfirmGlobal] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [killAsset, setKillAsset] = useState("futures");

  const load = useCallback(async () => {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return router.push("/login");
    const { data: me } = await sb.from("profiles").select("role").eq("id", user.id).single();
    if (me?.role !== "admin") return router.push("/dashboard");

    const [{ data: u }, { data: a }, { data: k }, { data: inv }, { data: rr }, { data: bc }] = await Promise.all([
      sb.from("profiles").select("*").order("created_at", { ascending: false }).limit(200),
      sb.from("audit_logs").select("action,actor,created_at,user_id").order("created_at", { ascending: false }).limit(200),
      sb.from("kill_switches").select("id,scope,reason,active,created_at,user_id").eq("active", true),
      sb.from("invite_codes").select("*").order("created_at", { ascending: false }).limit(50),
      sb.from("risk_rules").select("user_id,approval_only"),
      sb.from("broker_connections").select("user_id,broker,status,environment"),
    ]);
    setUsers((u ?? []) as UserRow[]);
    setAudit((a ?? []).slice(0, 50));
    setKills((k ?? []) as KillRow[]);
    setInvites((inv ?? []) as InviteRow[]);
    setRisks((rr ?? []) as RiskRow[]);
    setConns((bc ?? []) as ConnRow[]);
    const acts: Record<string, string> = {};
    for (const row of a ?? []) {
      if (row.user_id && !acts[row.user_id]) acts[row.user_id] = row.created_at;
    }
    setLastActivity(acts);

    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const [{ data: ai }, { count: pTotal }, { count: pCached }] = await Promise.all([
      sb.from("ai_usage_logs").select("tokens_in,tokens_out,cost_usd").gte("created_at", since),
      sb.from("provider_usage_logs").select("id", { count: "exact", head: true }).gte("created_at", since),
      sb.from("provider_usage_logs").select("id", { count: "exact", head: true }).eq("cached", true).gte("created_at", since),
    ]);
    setUsage({
      ai: (ai ?? []).reduce((s, r) => s + r.tokens_in + r.tokens_out, 0),
      aiCost: (ai ?? []).reduce((s, r) => s + Number(r.cost_usd), 0),
      provider: pTotal ?? 0, cached: pCached ?? 0,
    });
  }, [router]);
  useEffect(() => { load(); }, [load]);

  async function act(action: string, body: Record<string, unknown>) {
    setMsg("");
    try {
      const r = await callFn<{ code?: string }>("admin-actions", { action, ...body });
      setMsg(r.code ? `✓ Invite created: ${r.code}` : `✓ ${action}`);
      load();
    } catch (e) { setMsg(`✗ ${(e as Error).message}`); }
  }

  const pending = users.filter((u) => u.status === "pending");
  const globalKill = kills.find((k) => k.scope === "global");

  return (
    <div className="space-y-6">
      <div className="card p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">Admin Console</h1>
          {globalKill && <span className="chip-danger">Global kill switch active</span>}
        </div>
        {msg && <div className="text-sm mt-2">{msg}</div>}
      </div>

      <div className="flex gap-2 overflow-x-auto">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`matrix-chip ${tab === t ? "matrix-on" : "matrix-off"}`}>
            {TAB_LABEL[t]}
            {t === "users" && pending.length > 0 && ` (${pending.length})`}
          </button>
        ))}
      </div>

      {/* ------------------------------------------------- live approvals --- */}
      {tab === "live" && (
        <div className="space-y-3">
          <p className="help-text">Everything you need to approve or revoke live execution, per user. The server re-verifies all of this on every order regardless.</p>
          {users.filter((u) => u.status === "approved").length === 0 && (
            <div className="card p-8 text-center text-muted text-sm">No approved traders yet.</div>
          )}
          {users.filter((u) => u.status === "approved").map((u) => {
            const risk = risks.find((r) => r.user_id === u.id);
            const userConns = conns.filter((c) => c.user_id === u.id && c.broker !== "paper");
            const liveConn = userConns.find((c) => c.status === "connected");
            const userKill = kills.find((k) => k.user_id === u.id);
            const terms = !!u.terms_accepted_at && !!u.risk_disclosure_accepted_at;
            const readiness = [terms, !!liveConn, u.live_trading_enabled, !(risk?.approval_only ?? true)].filter(Boolean).length;
            return (
              <div key={u.id} className="card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm">{u.email}</span>
                  <span className="chip-ghost">{u.plan_id}</span>
                  <span className={u.live_trading_enabled ? "chip-secure" : "chip-ghost"}>{u.live_trading_enabled ? "LIVE ENABLED" : "live off"}</span>
                  {userKill && <span className="chip-danger">kill switch on</span>}
                  <span className="ml-auto text-xs text-muted">
                    Readiness {readiness}/4 · last active {lastActivity[u.id] ? new Date(lastActivity[u.id]).toLocaleDateString() : "—"}
                  </span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3 text-xs">
                  <div className={`card p-2 ${terms ? "border-mission/30" : ""}`}>
                    <span className={terms ? "check-pass" : "check-wait"}>{terms ? "✓" : "○"}</span> Terms
                    <div className="text-muted mt-0.5">{terms ? `${new Date(u.terms_accepted_at!).toLocaleDateString()} · v${u.terms_version}` : "not acknowledged"}</div>
                  </div>
                  <div className={`card p-2 ${liveConn ? "border-mission/30" : ""}`}>
                    <span className={liveConn ? "check-pass" : "check-wait"}>{liveConn ? "✓" : "○"}</span> Broker
                    <div className="text-muted mt-0.5">{userConns.length ? userConns.map((c) => `${c.broker} (${c.environment}/${c.status})`).join(", ") : "none"}</div>
                  </div>
                  <div className={`card p-2 ${u.live_trading_enabled ? "border-mission/30" : ""}`}>
                    <span className={u.live_trading_enabled ? "check-pass" : "check-wait"}>{u.live_trading_enabled ? "✓" : "○"}</span> Admin approval
                    <div className="text-muted mt-0.5">{u.live_trading_enabled ? "granted" : "not granted"}</div>
                  </div>
                  <div className={`card p-2 ${!(risk?.approval_only ?? true) ? "border-mission/30" : ""}`}>
                    <span className={!(risk?.approval_only ?? true) ? "check-pass" : "check-wait"}>{!(risk?.approval_only ?? true) ? "✓" : "○"}</span> Approval-only off
                    <div className="text-muted mt-0.5">{(risk?.approval_only ?? true) ? "still approval-only" : "live routing allowed"}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {["futures", "stocks", "options", "crypto", "forex"].map((ac) => {
                    const on = u.enabled_asset_classes?.includes(ac);
                    return (
                      <button key={ac} title={`Toggle live ${ac} for this user`}
                        onClick={() => act("set_asset_classes", { user_id: u.id, asset_classes: on ? u.enabled_asset_classes.filter((x) => x !== ac) : [...(u.enabled_asset_classes ?? []), ac] })}
                        className={`matrix-chip ${on ? "matrix-on" : "matrix-off"}`}>{ac}</button>
                    );
                  })}
                  <span className="ml-auto flex gap-1.5 flex-wrap">
                    <button className={u.live_trading_enabled ? "btn-reject !py-1 text-xs" : "btn-approve !py-1 text-xs"}
                      onClick={() => act("toggle_live_trading", { user_id: u.id, enabled: !u.live_trading_enabled })}
                      disabled={!terms && !u.live_trading_enabled}
                      title={!terms && !u.live_trading_enabled ? "User must acknowledge terms first" : ""}>
                      {u.live_trading_enabled ? "Disable live" : "Enable live"}
                    </button>
                    <button className="btn-neutral !py-1 text-xs" onClick={() => act("force_approval_only", { user_id: u.id })}>Force approval-only</button>
                    <button className="btn-neutral !py-1 text-xs" onClick={() => { if (confirm("Reset terms acknowledgment? This also disables live trading until re-signed.")) act("reset_terms", { user_id: u.id }); }}>Reset terms</button>
                    <button className="btn-reject !py-1 text-xs" onClick={() => act("kill_switch_on", { scope: "user", user_id: u.id, reason: "admin action" })}>Kill switch</button>
                    <button className="btn-neutral !py-1 text-xs" onClick={() => setExpanded(expanded === u.id ? null : u.id)}>{expanded === u.id ? "Hide" : "Details"}</button>
                  </span>
                </div>
                {expanded === u.id && (
                  <div className="mt-3 pt-3 border-t border-line grid md:grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="label mb-1">Broker connections</div>
                      {userConns.length === 0 && <p className="text-muted">None</p>}
                      {userConns.map((c, i) => <p key={i} className="font-mono">{c.broker} · {c.environment} · {c.status}</p>)}
                    </div>
                    <div>
                      <div className="label mb-1">Enabled markets</div>
                      <p className="text-muted">{u.enabled_asset_classes?.length ? u.enabled_asset_classes.join(", ") : "none"}</p>
                      <div className="label mb-1 mt-2">Approval-only</div>
                      <p className="text-muted">{(risk?.approval_only ?? true) ? "on (safe)" : "off (live routing)"}</p>
                    </div>
                    <div>
                      <div className="label mb-1">Recent activity</div>
                      {audit.filter((a) => a.user_id === u.id).slice(0, 4).map((a, i) => (
                        <p key={i} className="font-mono text-muted">{new Date(a.created_at).toLocaleDateString()} {a.action}</p>
                      ))}
                      {audit.filter((a) => a.user_id === u.id).length === 0 && <p className="text-muted">No activity logged</p>}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ---------------------------------------------------------- users --- */}
      {tab === "users" && (
        <div className="space-y-6">
          {pending.length === 0 && users.length === 0 && (
            <div className="card p-8 text-center text-muted text-sm">No users yet.</div>
          )}
          {pending.length > 0 ? (
            <div>
              <div className="section-label mb-2">Pending approvals ({pending.length})</div>
              {pending.map((u) => (
                <div key={u.id} className="card p-3 flex flex-wrap items-center gap-3 mb-2 border-amber/40">
                  <span className="text-sm">{u.email}</span>
                  <span className="text-muted text-xs">{new Date(u.created_at).toLocaleDateString()}</span>
                  <span className="ml-auto flex gap-2">
                    <button className="btn-approve" onClick={() => act("approve_user", { user_id: u.id })}>Approve</button>
                    <button className="btn-reject" onClick={() => act("disable_user", { user_id: u.id })}>Deny</button>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="help-text">No pending approvals right now.</p>
          )}
          <div className="section-label mb-2">All users ({users.length})</div>
          <div className="space-y-2">
            {users.map((u) => (
              <div key={u.id} className="card p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{u.email}</span>
                  <span className="chip-ghost">{u.role}</span>
                  <span className={u.status === "approved" ? "chip-secure" : u.status === "pending" ? "chip-warn" : "chip-danger"}>{u.status}</span>
                  <select className="input !w-auto !py-1 text-xs" value={u.plan_id} onChange={(e) => act("set_plan", { user_id: u.id, plan_id: e.target.value })}>
                    {["recruit", "field_agent", "operative", "command"].map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  <button onClick={() => act("toggle_live_trading", { user_id: u.id, enabled: !u.live_trading_enabled })}
                    className={`matrix-chip ${u.live_trading_enabled ? "text-danger border-danger/40 bg-danger/10" : "matrix-off"}`}>
                    LIVE {u.live_trading_enabled ? "ON" : "OFF"}
                  </button>
                  {u.status === "approved" && <button className="btn-reject ml-auto !py-1 text-xs" onClick={() => act("disable_user", { user_id: u.id })}>Disable</button>}
                </div>
                <div className="flex gap-1 mt-2">
                  {["futures", "stocks", "options", "crypto", "forex"].map((ac) => {
                    const on = u.enabled_asset_classes?.includes(ac);
                    return (
                      <button key={ac} onClick={() => act("set_asset_classes", { user_id: u.id, asset_classes: on ? u.enabled_asset_classes.filter((x) => x !== ac) : [...(u.enabled_asset_classes ?? []), ac] })}
                        className={`matrix-chip ${on ? "matrix-on" : "matrix-off"}`}>{ac.slice(0, 3).toUpperCase()}</button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* -------------------------------------------------------- invites --- */}
      {tab === "invites" && (
        <div className="space-y-4">
          <div className="card p-5">
            <div className="section-label mb-3">Create invite code</div>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="label">Plan</label>
                <select className="input !w-auto mt-1" value={invitePlan} onChange={(e) => setInvitePlan(e.target.value)}>
                  {["recruit", "field_agent", "operative", "command"].map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Max uses</label>
                <input type="number" min={1} max={500} className="input !w-24 mt-1 font-mono" value={inviteUses} onChange={(e) => setInviteUses(Number(e.target.value))} />
              </div>
              <button className="btn-intel" onClick={() => act("create_invite", { plan_id: invitePlan, max_uses: inviteUses })}>Generate Code</button>
            </div>
            <p className="help-text mt-3">Codes auto-approve signups and assign the selected plan — great for Academy cohorts, beta waves, and affiliates.</p>
          </div>
          <div className="section-label">Active codes</div>
          {invites.length === 0 && <p className="text-muted text-sm">No codes issued yet.</p>}
          {invites.map((c) => {
            const spent = c.used_count >= c.max_uses;
            return (
              <div key={c.code} className="card p-3 flex flex-wrap items-center gap-3">
                <code className="font-mono font-bold text-intel">{c.code}</code>
                <span className="chip-ghost">{c.plan_id ?? "recruit"}</span>
                <span className={spent ? "chip-danger" : "chip-secure"}>{c.used_count}/{c.max_uses} used</span>
                <span className="text-muted text-xs ml-auto">{new Date(c.created_at).toLocaleDateString()}</span>
                <button className="btn-neutral !py-1 text-xs" onClick={() => { navigator.clipboard.writeText(c.code); setMsg(`✓ Copied ${c.code}`); }}>Copy</button>
              </div>
            );
          })}
        </div>
      )}

      {/* ---------------------------------------------------------- usage --- */}
      {tab === "usage" && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="tile"><div className="label">AI tokens (30d)</div><div className="font-mono text-2xl font-bold">{usage.ai.toLocaleString()}</div></div>
          <div className="tile"><div className="label">AI cost (30d)</div><div className="font-mono text-2xl font-bold text-amber">${usage.aiCost.toFixed(2)}</div></div>
          <div className="tile"><div className="label">Provider calls (30d)</div><div className="font-mono text-2xl font-bold">{usage.provider.toLocaleString()}</div></div>
          <div className="tile"><div className="label">Cache hit rate</div><div className="font-mono text-2xl font-bold text-mission">{usage.provider ? ((usage.cached / usage.provider) * 100).toFixed(0) : 0}%</div></div>
          <div className="card p-4 col-span-2 md:col-span-4">
            <div className="label mb-2">Demo data</div>
            <p className="help-text mb-3">Removes your own demo-strategy signals (and their scores, Luna notes, paper fills). Use between marketing recordings for a clean slate.</p>
            <button className="btn-neutral" onClick={() => { if (confirm("Delete your demo signals?")) act("reset_demo_data", {}); }}>Reset my demo data</button>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------- audit --- */}
      {tab === "audit" && (
        <div className="card p-4 font-mono text-xs space-y-1">
          {audit.length === 0 && <p className="text-muted">No activity yet.</p>}
          {audit.map((a, i) => (
            <div key={i}><span className="text-muted">{new Date(a.created_at).toLocaleString()}</span> · <span className="text-intel">[{a.actor}]</span> {a.action}</div>
          ))}
        </div>
      )}

      {/* ----------------------------------------------------- kill switch -- */}
      {tab === "kill" && (
        <div className="space-y-4">
          <div className="card p-5 border-danger/40">
            <div className="section-label mb-2" style={{ color: "#FF5470" }}>Global kill switch</div>
            <p className="help-text mb-3">Blocks ALL live execution for EVERY user immediately. Type GLOBAL to arm.</p>
            {!globalKill ? (
              <div className="flex gap-2">
                <input className="input !w-40 font-mono" placeholder="GLOBAL" value={confirmGlobal} onChange={(e) => setConfirmGlobal(e.target.value)} />
                <button className="btn-reject" disabled={confirmGlobal !== "GLOBAL"}
                  onClick={() => { act("kill_switch_on", { scope: "global", reason: "admin manual" }); setConfirmGlobal(""); }}>
                  Activate global kill switch
                </button>
              </div>
            ) : (
              <button className="btn-approve" onClick={() => act("kill_switch_off", { kill_switch_id: globalKill.id })}>Release global kill switch</button>
            )}
          </div>
          <div className="card p-5">
            <div className="section-label mb-2">Asset-class kill switch</div>
            <p className="help-text mb-3">Blocks live execution for a single market across all users — useful during a data outage or volatile event.</p>
            <div className="flex gap-2">
              <select className="input !w-40" value={killAsset} onChange={(e) => setKillAsset(e.target.value)}>
                {["futures", "stocks", "options", "crypto", "forex"].map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <button className="btn-reject" onClick={() => act("kill_switch_on", { scope: "global", asset_class: killAsset, reason: `admin ${killAsset} halt` })}>Halt {killAsset}</button>
            </div>
          </div>
          <div className="section-label">Active switches</div>
          {kills.length === 0 && <p className="text-muted text-sm">None active.</p>}
          {kills.map((k) => (
            <div key={k.id} className="card p-3 flex items-center gap-3">
              <span className="chip-danger">{k.scope}</span>
              <span className="text-sm text-muted">{k.reason ?? "—"} · {new Date(k.created_at).toLocaleString()}</span>
              <button className="btn-neutral ml-auto" onClick={() => act("kill_switch_off", { kill_switch_id: k.id })}>Release</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

