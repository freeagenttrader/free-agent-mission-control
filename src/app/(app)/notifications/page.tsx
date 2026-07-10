"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

interface Notif {
  id: string; type: string; severity: string; title: string; body: string | null;
  signal_id: string | null; read_at: string | null; created_at: string;
}

const SEV_DOT: Record<string, string> = { info: "text-intel", warning: "text-amber", critical: "text-danger" };

export default function Notifications() {
  const [rows, setRows] = useState<Notif[]>([]);
  const [tab, setTab] = useState<"unread" | "all">("unread");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const sb = supabase();
    let q = sb.from("notifications").select("*").order("created_at", { ascending: false }).limit(100);
    if (tab === "unread") q = q.is("read_at", null);
    const { data } = await q;
    setRows((data ?? []) as Notif[]);
  }, [tab]);

  useEffect(() => {
    load();
    const sb = supabase();
    const ch = sb.channel("notif-center")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, () => load())
      .subscribe();
    return () => { sb.removeChannel(ch); };
  }, [load]);

  async function markRead(id: string) {
    await supabase().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id);
    load();
  }
  async function markAllRead() {
    await supabase().from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
    load();
  }
  async function clearRead() {
    if (!confirm("Delete all read notifications? This can't be undone.")) return;
    await supabase().from("notifications").delete().not("read_at", "is", null);
    setMsg("✓ Cleared");
    setTimeout(() => setMsg(""), 1500);
    load();
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Notifications</h1>
        {msg && <span className="text-mission text-sm">{msg}</span>}
        <span className="ml-auto flex gap-2">
          <button className="btn-neutral !py-1 text-xs" onClick={markAllRead}>Mark all read</button>
          <button className="btn-neutral !py-1 text-xs" onClick={clearRead}>Clear read</button>
        </span>
      </div>

      <div className="flex gap-2">
        {(["unread", "all"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`matrix-chip ${tab === t ? "matrix-on" : "matrix-off"}`}>
            {t === "unread" ? "Unread" : "All"}
          </button>
        ))}
      </div>

      {rows.length === 0 && (
        <div className="card p-10 text-center">
          <p className="font-medium">{tab === "unread" ? "You're all caught up." : "No notifications yet."}</p>
          <p className="help-text mt-1">Signal alerts, trade updates, and risk events land here — and via push if enabled.</p>
          <Link href="/profile" className="btn-neutral mt-4 inline-flex">Notification settings</Link>
        </div>
      )}

      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className={`card p-3 flex gap-3 ${!r.read_at ? "border-intel/30" : "opacity-70"}`}>
            <span className={`${SEV_DOT[r.severity] ?? "text-muted"} mt-1`}>●</span>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium">{r.title}</div>
              {r.body && <p className="text-xs text-muted mt-0.5 line-clamp-2">{r.body}</p>}
              <div className="text-xs text-muted mt-1">{new Date(r.created_at).toLocaleString()}</div>
            </div>
            <div className="flex flex-col gap-1 shrink-0">
              {r.signal_id && <Link href={`/signals/${r.signal_id}`} className="btn-intel !py-1 text-xs">View signal</Link>}
              {!r.read_at && <button className="btn-neutral !py-1 text-xs" onClick={() => markRead(r.id)}>Mark read</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
