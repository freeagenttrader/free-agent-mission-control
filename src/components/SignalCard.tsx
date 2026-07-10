"use client";
import { useState } from "react";
import Link from "next/link";
import { ASSET_LABEL, GRADE_COLOR, LunaRow, ScoreRow, SignalRow, callFn } from "@/lib/supabase";

export function ScoreBadge({ grade, score }: { grade?: string; score?: number }) {
  if (!grade) return <span className="chip-ghost animate-pulse">Scoring…</span>;
  return (
    <span className={`chip ${GRADE_COLOR[grade] ?? "text-muted border-line"}`}>
      Score {grade} · {score}
    </span>
  );
}

const STATUS_CHIP: Record<string, string> = {
  awaiting_approval: "chip-warn",
  blocked: "chip-danger",
  paper_routed: "chip-classified",
  live_routed: "chip-secure",
  rejected: "chip-ghost",
  expired: "chip-ghost",
  failed: "chip-danger",
  delayed: "chip-warn",
};

const STATUS_LABEL: Record<string, string> = {
  awaiting_approval: "Ready for review",
  blocked: "Blocked",
  paper_routed: "Paper traded",
  live_routed: "Live sent",
  rejected: "Rejected",
  expired: "Expired",
  failed: "Failed",
  delayed: "Delayed",
};

export default function SignalCard({ signal, score, luna, onChanged, liveReason }: {
  signal: SignalRow; score?: ScoreRow; luna?: LunaRow; onChanged?: () => void;
  /** When set, live execution is unavailable and this explains why. */
  liveReason?: string | null;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmLive, setConfirmLive] = useState(false);
  const [showWhy, setShowWhy] = useState(false);
  const n = signal.normalized ?? {};
  const actionable = ["awaiting_approval", "scored", "delayed"].includes(signal.status);
  const isLong = signal.side === "BUY" || signal.side === "BULLISH";
  const riskAmt = n.estimatedRiskUsd;
  const rewardAmt = riskAmt !== undefined && n.rewardRiskRatio !== undefined
    ? Number((riskAmt * n.rewardRiskRatio).toFixed(0)) : undefined;

  async function decide(decision: string, params: Record<string, unknown> = {}) {
    setBusy(decision); setError("");
    try {
      await callFn("trade-decision", { signal_id: signal.id, decision, params });
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null); setConfirmLive(false);
    }
  }

  return (
    <div className={`card p-4 ${signal.status === "awaiting_approval" ? "border-amber/30" : ""} ${signal.status === "live_routed" ? "border-mission/30" : ""}`}>
      {/* header */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip-classified">{ASSET_LABEL[signal.asset_class]}</span>
        <span className="font-mono font-bold text-xl">{signal.symbol}</span>
        <span className={isLong ? "chip-secure" : "chip-danger"}>{isLong ? "▲" : "▼"} {signal.side}</span>
        <span className="chip-ghost">{n.strategyName ?? "—"}</span>
        <span className="ml-auto flex items-center gap-2">
          <ScoreBadge grade={score?.grade} score={score?.score} />
          <span className={STATUS_CHIP[signal.status] ?? "chip-ghost"}>{STATUS_LABEL[signal.status] ?? signal.status}</span>
        </span>
      </div>
      <div className="text-xs text-muted mt-1">Received {new Date(signal.created_at).toLocaleTimeString()} · {signal.mode.replace("_", " ")} mode</div>

      {/* price levels */}
      <div className="grid grid-cols-3 gap-2 mt-3 font-mono text-sm bg-panel2/60 border border-line rounded-lg p-3">
        <div><div className="label">Entry</div><div>{n.entry ?? "—"}</div></div>
        <div><div className="label">Stop</div><div className="text-danger">{n.stop ?? "—"}</div></div>
        <div><div className="label">Target</div><div className="text-mission">{n.target ?? "—"}</div></div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-muted">
        <span>Size: {n.quantity ?? "—"} {n.quantityType ?? ""}</span>
        {riskAmt !== undefined && <span>Risk: <span className="text-danger">${riskAmt}</span></span>}
        {rewardAmt !== undefined && <span>Reward: <span className="text-mission">${rewardAmt}</span></span>}
        {n.rewardRiskRatio !== undefined && <span>R:R {n.rewardRiskRatio}:1</span>}
      </div>

      {/* warnings */}
      {(signal.warnings?.length > 0 || (score?.block_reasons?.length ?? 0) > 0) && (
        <div className="mt-3 text-xs space-y-1">
          {score?.block_reasons?.map((w) => <div key={w} className="text-danger">⛔ {w}</div>)}
          {signal.warnings?.map((w) => <div key={w} className="text-amber">⚠ {w}</div>)}
        </div>
      )}

      {/* rule checks (collapsed) */}
      {score?.breakdown && score.breakdown.length > 0 && (
        <button className="text-xs text-muted hover:text-intel mt-2" onClick={() => setShowWhy(!showWhy)}>
          {showWhy ? "▲ Hide" : "▼ Show"} rule checks ({score.breakdown.filter((c) => c.status === "pass").length} passed
          {score.breakdown.some((c) => c.status === "warning") ? `, ${score.breakdown.filter((c) => c.status === "warning").length} warnings` : ""})
        </button>
      )}
      {showWhy && score?.breakdown && (
        <div className="mt-2 space-y-0.5 font-mono text-xs border border-line rounded-lg p-3 bg-panel2/40">
          {score.breakdown.map((c, i) => (
            <div key={i} className="flex gap-2">
              <span className={c.status === "pass" ? "text-mission" : c.status === "warning" ? "text-amber" : c.status === "block" ? "text-danger" : "text-muted"}>
                {c.status === "pass" ? "✓" : c.status === "warning" ? "⚠" : c.status === "block" ? "⛔" : "·"}
              </span>
              <span className="w-44 shrink-0">{c.name}</span>
              <span className={`w-10 text-right ${c.points > 0 ? "text-mission" : c.points < 0 ? "text-danger" : "text-muted"}`}>{c.points > 0 ? `+${c.points}` : c.points || ""}</span>
              <span className="text-muted truncate">{c.detail}</span>
            </div>
          ))}
        </div>
      )}

      {/* Luna */}
      {luna && (
        <div className="mt-3 border border-luna/30 bg-luna/5 rounded-lg p-3">
          <div className="text-xs font-semibold text-luna mb-1">Luna&apos;s Read{luna.provider === "fallback" ? " (rule summary)" : ""}</div>
          <p className="text-sm">{luna.summary}</p>
        </div>
      )}

      {error && <div className="mt-3 text-danger text-xs border border-danger/40 bg-danger/10 rounded-lg p-2">{error}</div>}

      {/* actions */}
      {actionable ? (
        <>
          {/* mobile: big thumb-friendly grid · desktop: inline row */}
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap gap-2 mt-4">
            <button className="btn-intel !py-3 sm:!py-2 order-1 sm:order-2" disabled={!!busy} onClick={() => decide("paper")}>{busy === "paper" ? "Filling…" : "Paper"}</button>
            <button className="btn-reject !py-3 sm:!py-2 order-2 sm:order-4" disabled={!!busy} onClick={() => decide("reject")}>Reject</button>
            {!liveReason ? (
              !confirmLive ? (
                <button className="btn-approve !py-3 sm:!py-2 order-3 sm:order-1" disabled={!!busy} onClick={() => setConfirmLive(true)}>Approve</button>
              ) : (
                <button className="btn-approve shadow-glow !py-3 sm:!py-2 order-3 sm:order-1" disabled={!!busy} onClick={() => decide("approve_live", { confirmation: "CONFIRM" })}>
                  {busy === "approve_live" ? "Sending…" : "Confirm live"}
                </button>
              )
            ) : (
              <button className="btn-approve opacity-40 cursor-not-allowed !py-3 sm:!py-2 order-3 sm:order-1" title={liveReason}>Live locked</button>
            )}
            <button className="btn-neutral hidden sm:inline-flex sm:order-3" disabled={!!busy} onClick={() => decide("delay", { minutes: 15 })}>Delay 15m</button>
            <Link href={`/signals/${signal.id}`} className="btn-luna col-span-3 sm:col-span-1 sm:ml-auto order-4 sm:order-5">Details</Link>
          </div>
          {liveReason && <p className="text-xs text-muted mt-2">ⓘ {liveReason}</p>}
        </>
      ) : (
        <div className="flex mt-4">
          <Link href={`/signals/${signal.id}`} className="btn-luna ml-auto">Details</Link>
        </div>
      )}
    </div>
  );
}
