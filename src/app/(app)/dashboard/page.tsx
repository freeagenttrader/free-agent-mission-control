"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase, SignalRow, ScoreRow, LunaRow } from "@/lib/supabase";
import { launchDemoMode, sendDemoSignal } from "@/lib/demo";
import SignalCard from "@/components/SignalCard";

interface FullSignal { signal: SignalRow; score?: ScoreRow; luna?: LunaRow; }
interface SetupStep { label: string; desc: string; done: boolean; href: string; }

const FILTERS: [string, string][] = [
  ["active", "Needs review"], ["live_routed", "Live"], ["paper_routed", "Paper"],
  ["blocked", "Blocked"], ["rejected", "Rejected"], ["all", "All"],
];

const PLAN_LABEL: Record<string, string> = { recruit: "Starter", field_agent: "Field Agent", operative: "Operative", command: "Command" };

export default function Dashboard() {
  const [signals, setSignals] = useState<FullSignal[]>([]);
  const [filter, setFilter] = useState<string>("active");
  const [stats, setStats] = useState({ pending: 0, live: 0, paper: 0, rejected: 0, blocked: 0, todayTotal: 0 });
  const [risk, setRisk] = useState({ dailyPnl: 0, maxDailyLoss: 500, tradesToday: 0, maxTrades: 5, mode: "balanced", approvalOnly: true });
  const [killActive, setKillActive] = useState(false);
  const [events, setEvents] = useState<{ event: string; event_time: string; impact: string }[]>([]);
  const [brokers, setBrokers] = useState<{ broker: string; status: string; environment: string }[]>([]);
  const [liveReason, setLiveReason] = useState<string | null>(null);
  const [plan, setPlan] = useState("recruit");
  const [lunaBrief, setLunaBrief] = useState({ mode: "Quiet", newsRisk: "Low", note: "" });
  const [demoMsg, setDemoMsg] = useState("");
  const [demoBusy, setDemoBusy] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [setupSteps, setSetupSteps] = useState<SetupStep[]>([]);
  const [setupDismissed, setSetupDismissed] = useState(true);

  const load = useCallback(async () => {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;

    const since = new Date(); since.setHours(0, 0, 0, 0);
    let q = sb.from("signals").select("*").order("created_at", { ascending: false }).limit(40);
    if (filter === "active") q = q.in("status", ["received", "normalized", "enriched", "scored", "awaiting_approval", "delayed"]);
    else if (filter !== "all") q = q.eq("status", filter);
    const { data: sigs } = await q;

    const ids = (sigs ?? []).map((s) => s.id);
    const [{ data: scores }, { data: lunas }] = await Promise.all([
      sb.from("trade_scores").select("*").in("signal_id", ids),
      sb.from("luna_summaries").select("*").in("signal_id", ids),
    ]);
    setSignals((sigs ?? []).map((s) => ({
      signal: s as SignalRow,
      score: (scores ?? []).find((x) => x.signal_id === s.id) as ScoreRow | undefined,
      luna: (lunas ?? []).find((x) => x.signal_id === s.id) as LunaRow | undefined,
    })));

    const count = (status: string[]) => sb.from("signals").select("id", { count: "exact", head: true }).in("status", status).gte("created_at", since.toISOString());
    const [p, a, pp, r, b, t] = await Promise.all([
      count(["awaiting_approval", "scored"]), count(["live_routed"]), count(["paper_routed"]), count(["rejected"]), count(["blocked"]),
      sb.from("signals").select("id", { count: "exact", head: true }).gte("created_at", since.toISOString()),
    ]);
    setStats({ pending: p.count ?? 0, live: a.count ?? 0, paper: pp.count ?? 0, rejected: r.count ?? 0, blocked: b.count ?? 0, todayTotal: t.count ?? 0 });

    const [{ data: profile }, { data: rules }, { data: papers }, { count: decToday }, { data: bc }, { data: kills }, { data: hook }, { count: acceptedHooks }, { count: anySignals }, { data: pushSubs }] = await Promise.all([
      sb.from("profiles").select("live_trading_enabled,terms_accepted_at,risk_disclosure_accepted_at,onboarding_step,plan_id,enabled_asset_classes,default_mode,trading_preferences,notification_settings").eq("id", user.id).single(),
      sb.from("risk_rules").select("max_daily_loss,max_trades_per_day,approval_only").eq("user_id", user.id).single(),
      sb.from("paper_trades").select("pnl").gte("created_at", since.toISOString()),
      sb.from("trade_decisions").select("id", { count: "exact", head: true }).gte("decided_at", since.toISOString()),
      sb.from("broker_connections").select("broker,status,environment"),
      sb.from("kill_switches").select("id").eq("active", true).eq("user_id", user.id),
      sb.from("tradingview_webhooks").select("secret").eq("user_id", user.id).single(),
      sb.from("webhook_logs").select("id", { count: "exact", head: true }).eq("status", "accepted"),
      sb.from("signals").select("id", { count: "exact", head: true }),
      sb.from("push_subscriptions").select("id").limit(1),
    ]);
    const dailyPnl = (papers ?? []).reduce((s, x) => s + Number(x.pnl ?? 0), 0);
    setRisk({
      dailyPnl, maxDailyLoss: Number(rules?.max_daily_loss ?? 500),
      tradesToday: decToday ?? 0, maxTrades: rules?.max_trades_per_day ?? 5,
      mode: profile?.default_mode ?? "balanced", approvalOnly: rules?.approval_only ?? true,
    });
    setBrokers(bc ?? []);
    setKillActive((kills ?? []).length > 0);
    setPlan(profile?.plan_id ?? "recruit");
    if (hook) setWebhookUrl(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tradingview-webhook/${hook.secret}`);

    // ---- setup launchpad: computed from real data, not just step counter ----
    const prefs = (profile?.trading_preferences ?? {}) as Record<string, unknown>;
    const notif = (profile?.notification_settings ?? {}) as Record<string, unknown>;
    const step = profile?.onboarding_step ?? 0;
    const realBroker = (bc ?? []).some((c) => c.broker !== "paper");
    const steps: SetupStep[] = [
      { label: "Account approved", desc: "You're in — welcome aboard.", done: true, href: "/dashboard" },
      { label: "Markets selected", desc: "Choose futures, stocks, options, crypto, forex.", done: (profile?.enabled_asset_classes?.length ?? 0) > 0, href: "/onboarding" },
      { label: "Trading mode set", desc: "Signals only, paper, approval, or live.", done: !!prefs.default_execution || step > 2, href: "/onboarding" },
      { label: "Alert strictness set", desc: "How aggressively signals are filtered.", done: step > 3, href: "/onboarding" },
      { label: "TradingView tested", desc: "Webhook received at least one alert.", done: (acceptedHooks ?? 0) > 0, href: "/tradingview" },
      { label: "Paper trading ready", desc: "The simulator is always on — no setup needed.", done: true, href: "/brokers" },
      { label: "Risk preset chosen", desc: "Daily loss caps and trade limits.", done: !!prefs.risk_preset || step > 6, href: "/strategies" },
      { label: "Notifications configured", desc: "Push or email so you never miss a signal.", done: (pushSubs?.length ?? 0) > 0 || notif.email === true || step > 7, href: "/profile" },
      { label: "Broker connected (or skipped)", desc: "Optional until you want live execution.", done: realBroker || prefs.broker_skipped === true, href: "/brokers" },
      { label: "First signal received", desc: "Demo or real — see the pipeline work.", done: (anySignals ?? 0) > 0, href: "/tradingview" },
    ];
    setSetupSteps(steps);
    setSetupDismissed(prefs.setup_dismissed === true || steps.every((s) => s.done));

    // live readiness
    const liveBrokerConn = (bc ?? []).some((c) => c.broker !== "paper" && c.status === "connected");
    if (!profile?.terms_accepted_at || !profile?.risk_disclosure_accepted_at) setLiveReason("Live unavailable: terms & risk disclosure not yet acknowledged.");
    else if (!liveBrokerConn) setLiveReason("Live unavailable: no broker connected — paper trading is ready to use.");
    else if (!profile?.live_trading_enabled) setLiveReason("Live unavailable: waiting on admin approval.");
    else if (rules?.approval_only) setLiveReason("Live prepared: approval-only mode is on — turn it off in Live Trading when ready.");
    else if ((kills ?? []).length) setLiveReason("Live paused: your kill switch is active.");
    else setLiveReason(null);

    // market intel
    const { data: ev } = await sb.from("economic_events").select("event,event_time,impact")
      .gte("event_time", new Date().toISOString())
      .lte("event_time", new Date(Date.now() + 24 * 36e5).toISOString())
      .order("event_time").limit(4);
    setEvents(ev ?? []);

    // Luna market brief: mode + news risk + note
    const high = (ev ?? []).filter((e) => e.impact === "high").length;
    const total = t.count ?? 0;
    const mode = high >= 2 ? "News-heavy" : total >= 8 ? "Active" : total >= 3 ? "Steady" : "Quiet";
    const newsRisk = high >= 2 ? "High" : high === 1 ? "Medium" : "Low";
    const { data: latestLuna } = await sb.from("luna_summaries").select("summary").order("created_at", { ascending: false }).limit(1).maybeSingle();
    let note: string;
    if (total === 0) {
      note = "Luna is standing by. Connect TradingView or send a demo signal, and I'll brief the setup before you act.";
    } else {
      const parts = [
        `${total} signal${total === 1 ? "" : "s"} today — ${p.count ?? 0} waiting on your review${(b.count ?? 0) > 0 ? `, ${b.count} blocked by your rules` : ""}.`,
        high > 0 ? `Watch the calendar: ${high} high-impact event${high > 1 ? "s" : ""} inside 24 hours.` : "Calendar is clear for the next 24 hours.",
        latestLuna ? `Latest read: ${latestLuna.summary}` : "",
      ];
      note = parts.filter(Boolean).join(" ");
    }
    setLunaBrief({ mode, newsRisk, note });
  }, [filter]);

  useEffect(() => {
    load();
    const sb = supabase();
    const ch = sb.channel("signals-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "signals" }, () => load())
      .subscribe();
    return () => { sb.removeChannel(ch); };
  }, [load]);

  async function toggleKill() {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;
    if (killActive) {
      await sb.from("kill_switches").update({ active: false, deactivated_at: new Date().toISOString() }).eq("user_id", user.id).eq("active", true);
    } else {
      await sb.from("kill_switches").insert({ scope: "user", user_id: user.id, reason: "manual", activated_by: user.id });
    }
    load();
  }

  async function demoOne() {
    setDemoMsg("Sending demo signal…");
    const r = await sendDemoSignal(webhookUrl, Math.floor(Math.random() * 6));
    setDemoMsg(r.ok ? "✓ Demo signal inbound — watch the queue." : `✗ ${r.error}`);
    setTimeout(() => setDemoMsg(""), 6000);
  }

  async function demoAll() {
    setDemoBusy(true);
    setDemoMsg("Demo Mode: sending 6 signals across all markets…");
    const sent = await launchDemoMode(webhookUrl, (n, total) => setDemoMsg(`Demo Mode: ${n}/${total} signals sent…`));
    setDemoMsg(`✓ Demo Mode complete — ${sent} signals across futures, stocks, options, crypto, and forex.`);
    setDemoBusy(false);
    setTimeout(() => setDemoMsg(""), 8000);
    load();
  }

  async function dismissSetup() {
    const sb = supabase();
    const { data: { user } } = await sb.auth.getUser();
    const { data: p } = await sb.from("profiles").select("trading_preferences").eq("id", user!.id).single();
    await sb.from("profiles").update({ trading_preferences: { ...(p?.trading_preferences ?? {}), setup_dismissed: true } }).eq("id", user!.id);
    setSetupDismissed(true);
  }

  const lossUsed = Math.max(0, -risk.dailyPnl);
  const lossPct = Math.min(100, (lossUsed / Math.max(1, risk.maxDailyLoss)) * 100);
  const liveBrokerConnected = brokers.some((b) => b.broker !== "paper" && b.status === "connected");
  const doneCount = setupSteps.filter((s) => s.done).length;

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------ command header --- */}
      <div className="card hud-frame dotgrid p-6">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex-1 min-w-60">
            <div className="section-label mb-1">Free Agent Trader</div>
            <h1 className="hud-title text-3xl">Mission Control</h1>
            <p className="help-text mt-2 max-w-xl">
              Your TradingView signals, Luna briefings, risk rules, and broker controls — all in one command center.
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex gap-2">
              <span className="chip-classified">Plan: {PLAN_LABEL[plan] ?? plan}</span>
              <span className={killActive ? "chip-danger" : "chip-secure"}>{killActive ? "Kill switch on" : "Systems go"}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-5">
          <button className="btn-primary" onClick={demoAll} disabled={demoBusy || !webhookUrl}>🚀 Launch Demo Mode</button>
          <button className="btn-intel" onClick={demoOne} disabled={demoBusy || !webhookUrl}>Send Demo Signal</button>
          <Link href="/tradingview" className="btn-neutral">Connect TradingView</Link>
          <Link href="/brokers" className="btn-neutral">Connect Broker</Link>
          <Link href="/strategies" className="btn-neutral">Risk Rules</Link>
          <button onClick={toggleKill} className={killActive ? "btn-reject animate-pulse-slow" : "btn-reject !bg-transparent"}>
            {killActive ? "Release Kill Switch" : "Kill Switch"}
          </button>
        </div>
        {demoMsg && <p className="text-sm mt-3 text-intel">{demoMsg}</p>}
      </div>

      {/* ---------------------------------------------- setup launchpad ---- */}
      {!setupDismissed && (
        <div className="card p-5 border-intel/30">
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <div className="font-semibold">Setup Launchpad</div>
            <span className="chip-classified">{doneCount}/10 complete</span>
            <div className="flex-1 min-w-32 h-1.5 bg-line rounded"><div className="h-1.5 bg-intel rounded transition-all" style={{ width: `${doneCount * 10}%` }} /></div>
            <Link href="/onboarding" className="btn-intel !py-1 text-xs">Continue setup</Link>
            <button className="btn-neutral !py-1 text-xs" onClick={dismissSetup}>Skip for now</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {setupSteps.map((s, i) => (
              <Link key={i} href={s.href} className={`card p-2.5 text-xs hover:border-intel/40 transition-colors ${s.done ? "opacity-70" : "border-amber/30"}`}>
                <div className="flex items-center gap-1.5">
                  <span className={s.done ? "check-pass" : "check-wait"}>{s.done ? "✓" : "○"}</span>
                  <span className="font-medium">{s.label}</span>
                </div>
                <p className="text-muted mt-1 leading-snug">{s.desc}</p>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* -------------------------------------------------- metrics row ---- */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="tile"><div className="label">Today&apos;s signals</div><div className="font-mono text-2xl font-bold">{stats.todayTotal}</div></div>
        <div className="tile"><div className="label">Pending approval</div><div className={`font-mono text-2xl font-bold ${stats.pending ? "text-amber" : ""}`}>{stats.pending}</div></div>
        <div className="tile"><div className="label">Live / Paper today</div><div className="font-mono text-2xl font-bold"><span className="text-mission">{stats.live}</span> / <span className="text-intel">{stats.paper}</span></div></div>
        <div className="tile"><div className="label">Paper P/L today</div><div className={`font-mono text-2xl font-bold ${risk.dailyPnl >= 0 ? "text-mission" : "text-danger"}`}>${risk.dailyPnl.toFixed(0)}</div></div>
      </div>

      {/* ------------------------------------------------------ panels ----- */}
      <div className="grid md:grid-cols-3 gap-4">
        <div className="card p-4 border-luna/30">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-xs font-semibold text-luna uppercase tracking-wider">Luna&apos;s Market Brief</span>
            <span className="chip-luna ml-auto">{lunaBrief.mode}</span>
          </div>
          <div className="flex gap-2 mb-2">
            <span className={lunaBrief.newsRisk === "High" ? "chip-danger" : lunaBrief.newsRisk === "Medium" ? "chip-warn" : "chip-secure"}>News risk: {lunaBrief.newsRisk}</span>
          </div>
          <p className="text-sm leading-relaxed">{lunaBrief.note}</p>
        </div>
        <div className="card p-4">
          <div className="section-label mb-2">Risk Check</div>
          <div className="text-xs text-muted mb-1">Daily loss — ${lossUsed.toFixed(0)} of ${risk.maxDailyLoss} used</div>
          <div className="h-2 bg-line rounded mb-3"><div className={`h-2 rounded ${lossPct > 80 ? "bg-danger" : lossPct > 50 ? "bg-amber" : "bg-mission"}`} style={{ width: `${lossPct}%` }} /></div>
          <div className="text-xs text-muted mb-1">Trades — {risk.tradesToday} of {risk.maxTrades}</div>
          <div className="h-2 bg-line rounded mb-3"><div className={`h-2 rounded ${risk.tradesToday >= risk.maxTrades ? "bg-danger" : "bg-intel"}`} style={{ width: `${Math.min(100, (risk.tradesToday / Math.max(1, risk.maxTrades)) * 100)}%` }} /></div>
          <div className="flex flex-wrap gap-1.5">
            <span className="chip-ghost">{risk.mode.replace("_", " ")} mode</span>
            <span className={risk.approvalOnly ? "chip-warn" : "chip-secure"}>{risk.approvalOnly ? "Approval-only" : "Live routing on"}</span>
          </div>
          <Link href="/strategies" className="text-intel text-xs mt-2 inline-block">Adjust risk rules →</Link>
        </div>
        <div className="card p-4">
          <div className="section-label mb-2">Brokers & Events</div>
          <div className="flex flex-wrap gap-1.5 mb-3">
            <span className="chip-secure">Paper ready</span>
            {brokers.filter((b) => b.broker !== "paper").map((b, i) => (
              <span key={i} className={b.status === "connected" ? "chip-secure" : "chip-warn"}>{b.broker} {b.status}</span>
            ))}
            {!liveBrokerConnected && <Link href="/brokers" className="chip-ghost hover:text-intel">+ connect broker</Link>}
          </div>
          {events.length > 0 ? events.slice(0, 3).map((e, i) => (
            <div key={i} className="text-xs mb-1">
              <span className={e.impact === "high" ? "text-danger" : "text-amber"}>●</span>{" "}
              {e.event} · {new Date(e.event_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </div>
          )) : <p className="text-xs text-muted">No major economic events in the next 24h.</p>}
        </div>
      </div>

      {liveReason && (
        <div className="card p-3 text-sm text-muted flex items-center gap-2">
          <span className="text-amber">ⓘ</span> {liveReason} <Link href="/live-access" className="text-intel ml-auto shrink-0">Live Trading →</Link>
        </div>
      )}

      {/* --------------------------------------------------- work queue ---- */}
      <div className="flex gap-2 overflow-x-auto pt-1">
        {FILTERS.map(([v, label]) => (
          <button key={v} onClick={() => setFilter(v)} className={`matrix-chip ${filter === v ? "matrix-on" : "matrix-off"}`}>{label}</button>
        ))}
      </div>

      <div className="space-y-4">
        {signals.length === 0 && (
          <div className="card hud-frame p-10 text-center">
            <p className="font-semibold text-lg">No signals yet.</p>
            <p className="help-text mt-1 max-w-md mx-auto">Connect TradingView or send a demo signal to see your first Mission Brief — scored, risk-checked, and explained by Luna.</p>
            <div className="flex flex-wrap gap-2 justify-center mt-5">
              <button className="btn-primary" onClick={demoAll} disabled={demoBusy || !webhookUrl}>Launch Demo Mode</button>
              <Link href="/tradingview" className="btn-intel">Connect TradingView</Link>
              <Link href="/brokers" className="btn-neutral">Connect Broker</Link>
              <Link href="/onboarding" className="btn-neutral">Open Setup Guide</Link>
            </div>
          </div>
        )}
        {signals.map((s) => (
          <SignalCard key={s.signal.id} signal={s.signal} score={s.score} luna={s.luna} onChanged={load} liveReason={liveReason} />
        ))}
      </div>
    </div>
  );
}
