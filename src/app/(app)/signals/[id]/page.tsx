"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase, SignalRow, ScoreRow, LunaRow } from "@/lib/supabase";
import SignalCard from "@/components/SignalCard";

const CHECK_ICON: Record<string, string> = { pass: "✓", warning: "⚠", block: "⛔", skipped: "·", unknown: "?" };
const CHECK_COLOR: Record<string, string> = { pass: "text-mission", warning: "text-amber", block: "text-danger", skipped: "text-muted", unknown: "text-muted" };

export default function SignalDetail() {
  const { id } = useParams<{ id: string }>();
  const [signal, setSignal] = useState<SignalRow | null>(null);
  const [score, setScore] = useState<ScoreRow | undefined>();
  const [luna, setLuna] = useState<LunaRow | undefined>();
  const [checks, setChecks] = useState<{ name: string; status: string; points: number; detail?: string }[]>([]);
  const [snapshot, setSnapshot] = useState<Record<string, unknown> | null>(null);
  const [decisions, setDecisions] = useState<{ decision: string; decided_at: string }[]>([]);
  const [auditRows, setAuditRows] = useState<{ action: string; actor: string; created_at: string }[]>([]);
  const [orders, setOrders] = useState<{ status: string; broker: string; avg_fill_price?: number; quantity: number }[]>([]);
  const [stratStats, setStratStats] = useState<{ name: string; total: number; paper: number; live: number; pnl: number } | null>(null);
  const [brokerReady, setBrokerReady] = useState<{ label: string; ok: boolean }>({ label: "Checking…", ok: false });
  const [liveReason, setLiveReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteSaved, setNoteSaved] = useState("");

  const load = useCallback(async () => {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    const [{ data: s }, { data: sc }, { data: l }, { data: rc }, { data: snap }, { data: dec }, { data: au }, { data: ord }, { data: n }] = await Promise.all([
      sb.from("signals").select("*").eq("id", id).single(),
      sb.from("trade_scores").select("*").eq("signal_id", id).maybeSingle(),
      sb.from("luna_summaries").select("*").eq("signal_id", id).maybeSingle(),
      sb.from("rule_checks").select("*").eq("signal_id", id).order("created_at"),
      sb.from("signal_context_snapshots").select("*").eq("signal_id", id).maybeSingle(),
      sb.from("trade_decisions").select("decision,decided_at").eq("signal_id", id).order("decided_at"),
      sb.from("audit_logs").select("action,actor,created_at").eq("entity_id", id).order("created_at"),
      sb.from("live_orders").select("status,broker,avg_fill_price,quantity").eq("signal_id", id),
      sb.from("signal_notes").select("note").eq("signal_id", id).maybeSingle(),
    ]);
    setSignal(s as SignalRow); setScore(sc ?? undefined); setLuna(l ?? undefined);
    setChecks(rc ?? []); setSnapshot(snap); setDecisions(dec ?? []); setAuditRows(au ?? []); setOrders(ord ?? []);
    if (n) setNote(n.note);

    if (s && user) {
      // related strategy performance
      if (s.strategy_id) {
        const [{ data: strat }, { data: sigs }, { data: papers }] = await Promise.all([
          sb.from("strategies").select("name").eq("id", s.strategy_id).single(),
          sb.from("signals").select("id,status").eq("strategy_id", s.strategy_id),
          sb.from("paper_trades").select("pnl,signal_id").not("pnl", "is", null),
        ]);
        const sigIds = new Set((sigs ?? []).map((x) => x.id));
        const pnl = (papers ?? []).filter((p) => sigIds.has(p.signal_id)).reduce((sum, p) => sum + Number(p.pnl ?? 0), 0);
        setStratStats({
          name: strat?.name ?? "Strategy",
          total: sigs?.length ?? 0,
          paper: (sigs ?? []).filter((x) => x.status === "paper_routed").length,
          live: (sigs ?? []).filter((x) => x.status === "live_routed").length,
          pnl,
        });
      }
      // broker readiness + live reason
      const [{ data: profile }, { data: rules }, { data: bc }, { data: kills }] = await Promise.all([
        sb.from("profiles").select("live_trading_enabled,terms_accepted_at,risk_disclosure_accepted_at").eq("id", user.id).single(),
        sb.from("risk_rules").select("approval_only").eq("user_id", user.id).single(),
        sb.from("broker_connections").select("broker,status,default_for_asset_classes").eq("status", "connected"),
        sb.from("kill_switches").select("id").eq("active", true).eq("user_id", user.id),
      ]);
      const match = (bc ?? []).find((c) => c.broker !== "paper" && (c.default_for_asset_classes ?? []).includes(s.asset_class));
      setBrokerReady(match
        ? { label: `${match.broker} ready for ${s.asset_class}`, ok: true }
        : { label: `No live broker set for ${s.asset_class} — paper always available`, ok: false });
      if (!profile?.terms_accepted_at || !profile?.risk_disclosure_accepted_at) setLiveReason("Live unavailable: terms & risk disclosure not acknowledged.");
      else if (!match) setLiveReason("Live unavailable: no broker connected for this market.");
      else if (!profile?.live_trading_enabled) setLiveReason("Live unavailable: waiting on admin approval.");
      else if (rules?.approval_only) setLiveReason("Live prepared: approval-only mode is on.");
      else if ((kills ?? []).length) setLiveReason("Live paused: kill switch active.");
      else setLiveReason(null);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  async function saveNote() {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    await sb.from("signal_notes").upsert({ signal_id: id, user_id: user!.id, note, updated_at: new Date().toISOString() });
    setNoteSaved("Saved ✓");
    setTimeout(() => setNoteSaved(""), 1500);
  }

  if (!signal) return <div className="text-sm text-muted animate-pulse">Loading signal…</div>;
  const news = (snapshot?.news ?? []) as { headline: string; source: string }[];
  const econ = (snapshot?.economic_events ?? []) as { event: string; impact: string; eventTime: string }[];
  const insider = (snapshot?.insider ?? []) as { type: string; insiderName?: string; filedAt?: string }[];
  const n = signal.normalized ?? {};

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex items-center gap-3">
        <Link href="/dashboard" className="text-muted hover:text-intel text-sm">← Dashboard</Link>
        <h1 className="text-2xl font-bold">Signal Review — {signal.symbol}</h1>
      </div>

      <SignalCard signal={signal} score={score} luna={luna} onChanged={load} liveReason={liveReason} />

      {/* order preview + broker readiness */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="card p-4">
          <div className="section-label mb-2">Order Preview</div>
          <div className="font-mono text-sm space-y-1">
            <div className="flex justify-between"><span className="text-muted">Action</span><span>{signal.side} {n.quantity ?? "—"} {n.quantityType ?? ""} {signal.symbol}</span></div>
            <div className="flex justify-between"><span className="text-muted">Type</span><span>Market{n.stop ? " + bracket" : ""}</span></div>
            {n.stop !== undefined && <div className="flex justify-between"><span className="text-muted">Protective stop</span><span className="text-danger">{n.stop}</span></div>}
            {n.target !== undefined && <div className="flex justify-between"><span className="text-muted">Profit target</span><span className="text-mission">{n.target}</span></div>}
            {n.estimatedRiskUsd !== undefined && <div className="flex justify-between"><span className="text-muted">Max risk</span><span className="text-danger">${n.estimatedRiskUsd}</span></div>}
          </div>
          <p className="text-xs text-muted mt-3">Paper fills simulate this order instantly. Live routing re-runs every safety check server-side.</p>
        </div>
        <div className="card p-4">
          <div className="section-label mb-2">Broker Readiness</div>
          <div className="flex items-center gap-2">
            <span className={brokerReady.ok ? "check-pass" : "check-wait"}>{brokerReady.ok ? "✓" : "○"}</span>
            <span className="text-sm">{brokerReady.label}</span>
          </div>
          {liveReason && <p className="text-xs text-muted mt-2">ⓘ {liveReason}</p>}
          {orders.length > 0 && (
            <div className="mt-3 pt-3 border-t border-line">
              {orders.map((o, i) => (
                <p key={i} className="font-mono text-xs">{o.broker} · {o.status} · qty {o.quantity}{o.avg_fill_price ? ` @ ${o.avg_fill_price}` : ""}</p>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* rule score breakdown */}
      <div className="card p-5">
        <div className="section-label mb-3">Risk Check — score breakdown {score && <span className="font-mono normal-case">({score.score}/100 · grade {score.grade})</span>}</div>
        <div className="space-y-1 font-mono text-sm">
          {checks.map((c, i) => (
            <div key={i} className="flex items-baseline gap-2">
              <span className={CHECK_COLOR[c.status]}>{CHECK_ICON[c.status]}</span>
              <span className="w-52 shrink-0">{c.name}</span>
              <span className={`w-12 text-right ${c.points > 0 ? "text-mission" : c.points < 0 ? "text-danger" : "text-muted"}`}>{c.points > 0 ? `+${c.points}` : c.points || ""}</span>
              <span className="text-muted text-xs truncate">{c.detail}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Luna full briefing */}
      {luna && (
        <div className="card p-5 border-luna/30">
          <div className="text-xs font-semibold text-luna uppercase tracking-wider mb-2">Luna&apos;s Full Briefing</div>
          <p className="text-sm">{luna.summary}</p>
          {luna.plain_english_reason && <p className="text-sm text-muted mt-2">{luna.plain_english_reason}</p>}
          <div className="flex flex-wrap gap-2 mt-3">
            <span className="chip-luna">Caution level: {luna.risk_level}</span>
            <span className="chip-ghost">Suggested: {luna.recommended_user_action}</span>
          </div>
        </div>
      )}

      {/* market context */}
      <div className="grid md:grid-cols-3 gap-4">
        <div className="card p-4">
          <div className="section-label mb-2">News</div>
          {news.length === 0 && <p className="text-muted text-xs">No headlines captured for this signal.</p>}
          {news.slice(0, 5).map((x, i) => <p key={i} className="text-xs mb-2">{x.headline} <span className="text-muted">— {x.source}</span></p>)}
        </div>
        <div className="card p-4">
          <div className="section-label mb-2">Economic Events</div>
          {econ.length === 0 && <p className="text-muted text-xs">None in the risk window.</p>}
          {econ.slice(0, 5).map((e, i) => (
            <p key={i} className={`text-xs mb-2 ${e.impact === "high" ? "text-danger" : ""}`}>{e.event} · {new Date(e.eventTime).toLocaleString()}</p>
          ))}
        </div>
        <div className="card p-4">
          <div className="section-label mb-2">Insider Activity</div>
          {insider.length === 0 && <p className="text-muted text-xs">No recent filings.</p>}
          {insider.slice(0, 5).map((t, i) => (
            <p key={i} className="text-xs mb-2">{t.type === "buy" ? "🟢 Buy" : "🔴 Sell"} {t.insiderName ?? "Form 4"} <span className="text-muted">{t.filedAt}</span></p>
          ))}
        </div>
      </div>

      {/* strategy performance */}
      {stratStats && (
        <div className="card p-4">
          <div className="section-label mb-2">Strategy Track Record — {stratStats.name}</div>
          <div className="flex flex-wrap gap-4 font-mono text-sm">
            <span>{stratStats.total} signals</span>
            <span className="text-intel">{stratStats.paper} paper</span>
            <span className="text-mission">{stratStats.live} live</span>
            <span className={stratStats.pnl >= 0 ? "text-mission" : "text-danger"}>${stratStats.pnl.toFixed(0)} paper P/L</span>
          </div>
        </div>
      )}

      {/* notes */}
      <div className="card p-4">
        <div className="flex items-center gap-2 mb-2">
          <div className="section-label">Your Notes</div>
          {noteSaved && <span className="text-mission text-xs">{noteSaved}</span>}
        </div>
        <textarea className="input min-h-24" placeholder="What did you see? Why did you take (or skip) this one? Notes build your edge."
          value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn-neutral mt-2" onClick={saveNote}>Save note</button>
      </div>

      {/* history */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="card p-4">
          <div className="section-label mb-2">Decision History</div>
          {decisions.length === 0 && <p className="text-muted text-xs">No decisions yet.</p>}
          {decisions.map((d, i) => <p key={i} className="font-mono text-xs mb-1">{new Date(d.decided_at).toLocaleString()} — {d.decision.replace("_", " ")}</p>)}
        </div>
        <div className="card p-4">
          <div className="section-label mb-2">Audit Trail</div>
          {auditRows.map((a, i) => <p key={i} className="font-mono text-xs mb-1">{new Date(a.created_at).toLocaleTimeString()} · [{a.actor}] {a.action}</p>)}
        </div>
      </div>

      <details className="card p-4">
        <summary className="text-sm text-muted cursor-pointer hover:text-intel">Raw TradingView payload</summary>
        <pre className="font-mono text-xs mt-3 overflow-x-auto text-muted">{JSON.stringify((signal as unknown as { raw_payload: unknown }).raw_payload, null, 2)}</pre>
      </details>
    </div>
  );
}
