"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Stats {
  total: number; approved: number; rejected: number; blocked: number; paper: number; live: number;
  wins: number; losses: number; pnl: number;
  byStrategy: Record<string, { total: number; pnl: number }>;
  byAsset: Record<string, number>;
  byHour: Record<string, { n: number; pnl: number }>;
}

export default function Performance() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [days, setDays] = useState(30);

  useEffect(() => {
    (async () => {
      const sb = supabase();
      const since = new Date(Date.now() - days * 864e5).toISOString();
      const [{ data: sigs }, { data: papers }] = await Promise.all([
        sb.from("signals").select("id,status,asset_class,strategy_id,created_at,normalized").gte("created_at", since),
        sb.from("paper_trades").select("pnl,created_at,symbol,signal_id").gte("created_at", since),
      ]);
      const { data: strats } = await sb.from("strategies").select("id,name");
      const stratName = (id: string | null) => strats?.find((s) => s.id === id)?.name ?? "Unknown";

      const s: Stats = { total: 0, approved: 0, rejected: 0, blocked: 0, paper: 0, live: 0, wins: 0, losses: 0, pnl: 0, byStrategy: {}, byAsset: {}, byHour: {} };
      for (const sig of sigs ?? []) {
        s.total++;
        if (sig.status === "live_routed") s.live++;
        if (sig.status === "paper_routed") s.paper++;
        if (sig.status === "rejected") s.rejected++;
        if (sig.status === "blocked") s.blocked++;
        s.byAsset[sig.asset_class] = (s.byAsset[sig.asset_class] ?? 0) + 1;
        const name = stratName(sig.strategy_id);
        s.byStrategy[name] = s.byStrategy[name] ?? { total: 0, pnl: 0 };
        s.byStrategy[name].total++;
      }
      for (const p of papers ?? []) {
        const pnl = Number(p.pnl ?? 0);
        s.pnl += pnl;
        if (pnl > 0) s.wins++; else if (pnl < 0) s.losses++;
        const h = new Date(p.created_at).getHours().toString().padStart(2, "0");
        s.byHour[h] = s.byHour[h] ?? { n: 0, pnl: 0 };
        s.byHour[h].n++; s.byHour[h].pnl += pnl;
      }
      setStats(s);
    })();
  }, [days]);

  function exportCsv() {
    (async () => {
      const sb = supabase();
      const { data } = await sb.from("signals").select("created_at,asset_class,symbol,side,status,mode").order("created_at", { ascending: false }).limit(1000);
      const rows = [["created_at", "asset_class", "symbol", "side", "status", "mode"],
        ...(data ?? []).map((r) => [r.created_at, r.asset_class, r.symbol, r.side, r.status, r.mode])];
      const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "mission-control-signals.csv";
      a.click();
    })();
  }

  if (!stats) return <div className="text-muted font-mono text-sm">COMPILING DEBRIEF…</div>;
  const decided = stats.wins + stats.losses;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-bold text-2xl">Performance Debrief</h1>
        <div className="flex gap-2 ml-auto">
          {[7, 30, 90].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={`chip cursor-pointer ${days === d ? "text-mission border-mission/40 bg-mission/10" : "text-muted border-line bg-panel2"}`}>{d}d</button>
          ))}
          <button className="btn-neutral" onClick={exportCsv}>Export CSV</button>
        </div>
      </div>

      {stats.total === 0 && (
        <div className="card p-10 text-center">
          <p className="font-medium">Your performance dashboard fills in after paper or live trades are completed.</p>
          <p className="help-text mt-1">Approve a few signals as paper trades and check back — every decision counts toward your track record.</p>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="card p-4"><div className="label">Total signals</div><div className="font-mono text-2xl font-bold">{stats.total}</div></div>
        <div className="card p-4"><div className="label">Paper / Live</div><div className="font-mono text-2xl font-bold">{stats.paper} / <span className="text-mission">{stats.live}</span></div></div>
        <div className="card p-4"><div className="label">Rejected / Blocked</div><div className="font-mono text-2xl font-bold">{stats.rejected} / <span className="text-danger">{stats.blocked}</span></div></div>
        <div className="card p-4">
          <div className="label">Paper P/L {decided > 0 && `(${((stats.wins / decided) * 100).toFixed(0)}% win)`}</div>
          <div className={`font-mono text-2xl font-bold ${stats.pnl >= 0 ? "text-mission" : "text-danger"}`}>${stats.pnl.toFixed(0)}</div>
        </div>
      </div>

      {/* Luna debrief — deterministic commentary, no AI cost */}
      {stats.total > 0 && (
        <div className="card p-5 border-luna/30">
          <div className="text-xs font-semibold text-luna mb-2">Luna&apos;s Debrief — last {days} days</div>
          <p className="text-sm leading-relaxed">
            {(() => {
              const bits: string[] = [];
              const acted = stats.paper + stats.live;
              bits.push(`You reviewed ${stats.total} signal${stats.total === 1 ? "" : "s"}: ${acted} traded (${stats.paper} paper, ${stats.live} live), ${stats.rejected} rejected, ${stats.blocked} blocked by your rules.`);
              if (stats.blocked > 0) bits.push(`Those ${stats.blocked} blocks are your risk rules doing their job — each one is a loss you didn't have to take to learn from.`);
              const strat = Object.entries(stats.byStrategy).sort((a, b) => b[1].total - a[1].total)[0];
              if (strat) bits.push(`Most active strategy: ${strat[0]} (${strat[1].total} signals).`);
              if (decided > 0) {
                const wr = (stats.wins / decided) * 100;
                bits.push(`Closed paper trades are running a ${wr.toFixed(0)}% win rate for ${stats.pnl >= 0 ? "a gain" : "a loss"} of $${Math.abs(stats.pnl).toFixed(0)}.`);
                if (wr < 40) bits.push("Consider tightening strictness or reviewing which setups you approve — the rule checks on each rejected card show what the filters saw.");
                else if (wr > 60 && stats.live === 0) bits.push("Solid paper results — if this holds, the Live Trading checklist is the next step.");
              } else {
                bits.push("No closed trades yet — set stops and targets on your alerts so the simulator can close positions automatically.");
              }
              return bits.join(" ");
            })()}
          </p>
          <p className="text-xs text-muted mt-2">Automated commentary based on your stats — informational, not financial advice.</p>
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-4">
        <div className="card p-5">
          <div className="label mb-3">By strategy</div>
          {Object.entries(stats.byStrategy).sort((a, b) => b[1].total - a[1].total).map(([name, v]) => (
            <div key={name} className="flex items-center gap-3 mb-2 text-sm">
              <span className="w-40 truncate">{name}</span>
              <div className="flex-1 bg-panel2 rounded h-2 overflow-hidden">
                <div className="bg-mission/60 h-2" style={{ width: `${(v.total / Math.max(1, stats.total)) * 100}%` }} />
              </div>
              <span className="font-mono text-xs w-8 text-right">{v.total}</span>
            </div>
          ))}
          {Object.keys(stats.byStrategy).length === 0 && <p className="text-muted text-xs">No data yet.</p>}
        </div>
        <div className="card p-5">
          <div className="label mb-3">By asset class</div>
          {Object.entries(stats.byAsset).map(([ac, n]) => (
            <div key={ac} className="flex items-center gap-3 mb-2 text-sm">
              <span className="w-40 uppercase">{ac}</span>
              <div className="flex-1 bg-panel2 rounded h-2 overflow-hidden">
                <div className="bg-intel/60 h-2" style={{ width: `${(n / Math.max(1, stats.total)) * 100}%` }} />
              </div>
              <span className="font-mono text-xs w-8 text-right">{n}</span>
            </div>
          ))}
          {Object.keys(stats.byAsset).length === 0 && <p className="text-muted text-xs">No data yet.</p>}
        </div>
      </div>

      <div className="card p-5">
        <div className="label mb-3">Best / worst hours (paper P/L)</div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(stats.byHour).sort(([a], [b]) => a.localeCompare(b)).map(([h, v]) => (
            <span key={h} className={`chip ${v.pnl >= 0 ? "text-mission border-mission/40 bg-mission/10" : "text-danger border-danger/40 bg-danger/10"}`}>
              {h}:00 · ${v.pnl.toFixed(0)} ({v.n})
            </span>
          ))}
          {Object.keys(stats.byHour).length === 0 && <p className="text-muted text-xs">Close some paper trades to populate time-window analysis.</p>}
        </div>
      </div>
    </div>
  );
}
