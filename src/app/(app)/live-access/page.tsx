"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

interface LegalDoc { id: string; version: string; title: string; body_md: string; }

export default function LiveTrading() {
  const [docs, setDocs] = useState<LegalDoc[]>([]);
  const [profile, setProfile] = useState<{
    terms_accepted_at: string | null; risk_disclosure_accepted_at: string | null;
    terms_version: string | null; live_trading_enabled: boolean; enabled_asset_classes: string[];
  } | null>(null);
  const [approvalOnly, setApprovalOnly] = useState(true);
  const [brokerConnected, setBrokerConnected] = useState<string | null>(null);
  const [killActive, setKillActive] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [openDoc, setOpenDoc] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;
    const [{ data: d }, { data: p }, { data: r }, { data: bc }, { data: kills }] = await Promise.all([
      sb.from("legal_documents").select("*").order("id"),
      sb.from("profiles").select("terms_accepted_at,risk_disclosure_accepted_at,terms_version,live_trading_enabled,enabled_asset_classes").eq("id", user.id).single(),
      sb.from("risk_rules").select("approval_only").eq("user_id", user.id).single(),
      sb.from("broker_connections").select("broker,status").eq("status", "connected").neq("broker", "paper").limit(1).maybeSingle(),
      sb.from("kill_switches").select("id").eq("active", true).eq("user_id", user.id),
    ]);
    setDocs(d ?? []);
    setProfile(p);
    setApprovalOnly(r?.approval_only ?? true);
    setBrokerConnected(bc?.broker ?? null);
    setKillActive((kills ?? []).length > 0);
  }, []);
  useEffect(() => { load(); }, [load]);

  const terms = docs.find((d) => d.id === "terms");
  const currentVersion = terms?.version;
  const acknowledged = !!profile?.terms_accepted_at && !!profile?.risk_disclosure_accepted_at && profile?.terms_version === currentVersion;

  async function accept() {
    setBusy(true); setMsg("");
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    const now = new Date().toISOString();
    const { error } = await sb.from("profiles").update({
      terms_accepted_at: now, risk_disclosure_accepted_at: now, terms_version: currentVersion,
    }).eq("id", user!.id);
    setBusy(false);
    if (error) return setMsg(`✗ ${error.message}`);
    setMsg("✓ Documents acknowledged.");
    setConfirm("");
    load();
  }

  async function turnOffApprovalOnly() {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    await sb.from("risk_rules").update({ approval_only: false }).eq("user_id", user!.id);
    setApprovalOnly(false);
  }

  if (!profile) return <div className="text-sm text-muted animate-pulse">Loading…</div>;

  const assetEnabled = (profile.enabled_asset_classes?.length ?? 0) > 0;
  const liveReady = acknowledged && !!brokerConnected && profile.live_trading_enabled && !approvalOnly && assetEnabled && !killActive;

  async function releaseKill() {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    await sb.from("kill_switches").update({ active: false, deactivated_at: new Date().toISOString() }).eq("user_id", user!.id).eq("active", true);
    setKillActive(false);
  }

  const CHECKLIST: { done: boolean; title: string; desc: string; action?: React.ReactNode }[] = [
    {
      done: acknowledged,
      title: "Terms & risk disclosure acknowledged",
      desc: acknowledged
        ? `Acknowledged ${profile.terms_accepted_at ? new Date(profile.terms_accepted_at).toLocaleDateString() : ""} (version ${profile.terms_version})`
        : "Review the documents below, then type CONFIRM to sign.",
    },
    {
      done: !!brokerConnected,
      title: "Live-capable broker connected",
      desc: brokerConnected ? `Connected: ${brokerConnected}` : "Paper trading needs no broker, but live execution does.",
      action: !brokerConnected ? <Link href="/brokers" className="btn-neutral !py-1 text-xs">Connect broker</Link> : undefined,
    },
    {
      done: profile.live_trading_enabled,
      title: "Admin live approval granted",
      desc: profile.live_trading_enabled
        ? "Live trading approved for your account."
        : acknowledged
          ? "Your acknowledgment is complete — a Free Agent admin reviews and enables live access. You'll get a notification."
          : "Available after you acknowledge the documents.",
      action: !profile.live_trading_enabled && acknowledged ? <span className="chip-warn">Pending admin</span> : undefined,
    },
    {
      done: !approvalOnly,
      title: "Approval-only mode turned off",
      desc: approvalOnly
        ? "Your personal safety is still on: orders can be prepared but never routed. Turn it off when ready — you can re-enable it anytime."
        : "Approval-only is off — approved signals route live.",
      action: approvalOnly && profile.live_trading_enabled
        ? <button className="btn-neutral !py-1 text-xs" onClick={turnOffApprovalOnly}>Turn off</button> : undefined,
    },
    {
      done: assetEnabled,
      title: "At least one market enabled",
      desc: assetEnabled ? `Enabled: ${profile.enabled_asset_classes.join(", ")}` : "Enable the markets you trade so live orders are permitted.",
      action: !assetEnabled ? <Link href="/profile" className="btn-neutral !py-1 text-xs">Choose markets</Link> : undefined,
    },
    {
      done: !killActive,
      title: "Kill switch inactive",
      desc: killActive ? "Your kill switch is active — all live routing is paused." : "No kill switch active.",
      action: killActive ? <button className="btn-neutral !py-1 text-xs" onClick={releaseKill}>Release</button> : undefined,
    },
  ];

  const statusLabel = killActive ? "Kill Switch Active"
    : liveReady ? "Live Trading Enabled"
    : acknowledged && brokerConnected && !profile.live_trading_enabled ? "Live Trading Ready — Approval Required"
    : "Live Trading Locked";

  return (
    <div className="max-w-3xl space-y-6 pb-24 md:pb-8">
      <div>
        <h1 className="text-2xl font-bold">Live Trading</h1>
        <p className="help-text mt-1">Six checks unlock live execution. Every one is re-verified server-side on every single order — paper trading works without any of them.</p>
      </div>

      {/* final status banner */}
      <div className={`card p-4 flex items-center gap-3 ${killActive ? "border-danger/40" : liveReady ? "border-mission/40" : "border-amber/30"}`}>
        <span className="text-2xl">{killActive ? "🔴" : liveReady ? "🟢" : "🟡"}</span>
        <div>
          <div className="font-semibold">{statusLabel}</div>
          <p className="help-text">
            {liveReady
              ? "Approved signals will route to your broker. Your kill switch is one click away on the Dashboard."
              : `Remaining: ${CHECKLIST.filter((c) => !c.done).map((c) => c.title.toLowerCase()).join(" → ") || "nothing"}`}
          </p>
        </div>
      </div>

      {/* checklist */}
      <div className="space-y-3">
        {CHECKLIST.map((c, i) => (
          <div key={i} className="check-row">
            <span className={`text-lg leading-none mt-0.5 ${c.done ? "check-pass" : "check-wait"}`}>{c.done ? "✓" : "○"}</span>
            <div className="flex-1">
              <div className="font-medium text-sm">{i + 1}. {c.title}</div>
              <p className="help-text mt-0.5">{c.desc}</p>
            </div>
            {c.action}
          </div>
        ))}
      </div>

      {/* legal documents */}
      <div>
        <h2 className="font-semibold mb-1">Legal documents</h2>
        <p className="text-xs text-amber mb-3">Draft — pending attorney review before public launch. Not final legal language.</p>
        <div className="space-y-2">
          {docs.map((d) => (
            <div key={d.id} className="card">
              <button className="w-full flex items-center justify-between p-4 text-left" onClick={() => setOpenDoc(openDoc === d.id ? null : d.id)}>
                <span className="font-medium text-sm">{d.title}</span>
                <span className="text-muted text-xs font-mono">v{d.version} {openDoc === d.id ? "▲" : "▼"}</span>
              </button>
              {openDoc === d.id && (
                <div className="px-4 pb-4">
                  <div className="text-sm text-muted whitespace-pre-wrap max-h-80 overflow-y-auto border border-line rounded-lg p-4 bg-panel2">{d.body_md}</div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* acknowledgment */}
      {!acknowledged && docs.length > 0 && (
        <div className="card p-5 border-amber/40">
          <div className="font-semibold text-sm mb-2">Acknowledgment</div>
          <p className="help-text mb-3">
            I have read the Terms of Use, Risk Disclosure, AI Disclaimer, and Broker Connection Disclosure.
            I understand I can lose money — including more than my deposit in leveraged markets — and I accept
            full responsibility for every trade I approve. Type <span className="font-mono text-ink">CONFIRM</span> to sign.
          </p>
          <div className="flex gap-2">
            <input className="input !w-40 font-mono" placeholder="CONFIRM" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            <button className="btn-approve" disabled={busy || confirm !== "CONFIRM"} onClick={accept}>
              {busy ? "Saving…" : "Acknowledge & Sign"}
            </button>
          </div>
        </div>
      )}

      {msg && <div className="card p-3 text-sm">{msg}</div>}
    </div>
  );
}
