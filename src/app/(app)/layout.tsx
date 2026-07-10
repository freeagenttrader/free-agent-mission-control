"use client";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { getPushState, subscribePush, unsubscribePush, PushState } from "@/lib/push";

const NAV: { href: string; label: string; admin?: boolean }[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/tradingview", label: "TradingView" },
  { href: "/brokers", label: "Brokers" },
  { href: "/strategies", label: "Risk Rules" },
  { href: "/live-access", label: "Live Trading" },
  { href: "/performance", label: "Performance" },
  { href: "/profile", label: "Profile & Settings" },
  { href: "/admin", label: "Admin Console", admin: true },
];

const PLAN_LABEL: Record<string, string> = {
  recruit: "Starter", field_agent: "Field Agent", operative: "Operative", command: "Command",
};

function nySession(now: Date): { label: string; cls: string } {
  const ny = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const day = ny.getDay(), mins = ny.getHours() * 60 + ny.getMinutes();
  if (day === 0 || day === 6) return { label: "Weekend", cls: "text-amber" };
  if (mins >= 570 && mins < 960) return { label: "Market open", cls: "text-mission" };
  if (mins >= 960 && mins < 1200) return { label: "After hours", cls: "text-amber" };
  return { label: "Overnight", cls: "text-muted" };
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [unread, setUnread] = useState(0);
  const [push, setPush] = useState<PushState>("unsupported");
  const [callsign, setCallsign] = useState("Agent");
  const [plan, setPlan] = useState("recruit");
  const [streak, setStreak] = useState(0);
  const [clock, setClock] = useState("");

  useEffect(() => { getPushState().then(setPush).catch(() => {}); }, []);
  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }));
    tick();
    const t = setInterval(tick, 15000);
    return () => clearInterval(t);
  }, []);
  const session = useMemo(() => nySession(new Date()), [clock]);

  async function togglePush() {
    try {
      setPush(push === "subscribed" ? await unsubscribePush() : await subscribePush());
    } catch (e) { alert((e as Error).message); }
  }

  useEffect(() => {
    const sb = supabase();
    (async () => {
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return router.push("/login");
      const { data: p } = await sb.from("profiles").select("status,role,display_name,email,plan_id").eq("id", user.id).single();
      if (p?.status !== "approved") return router.push("/pending");
      setIsAdmin(p.role === "admin");
      setCallsign(p.display_name || p.email?.split("@")[0] || "Agent");
      setPlan(p.plan_id ?? "recruit");

      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const { data: dec } = await sb.from("trade_decisions").select("decided_at").gte("decided_at", since);
      const days = new Set((dec ?? []).map((d) => new Date(d.decided_at).toDateString()));
      let s = 0;
      for (let i = 0; i < 30; i++) {
        const day = new Date(Date.now() - i * 864e5).toDateString();
        if (days.has(day)) s++;
        else if (i > 0) break;
      }
      setStreak(s);

      const { count } = await sb.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
      setUnread(count ?? 0);
      setReady(true);

      sb.channel("notif").on("postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        () => setUnread((u) => u + 1),
      ).subscribe();
    })();
  }, [router]);

  if (!ready) {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <div className="text-sm text-muted animate-pulse">Loading your command center…</div>
      </main>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* top bar */}
      <header className="sticky top-0 z-40 border-b border-line bg-void/90 backdrop-blur px-4 py-2.5 flex items-center gap-3 overflow-x-auto">
        <Link href="/dashboard" className="hud-title text-sm md:hidden whitespace-nowrap">Free <span className="text-mission">Agent</span></Link>
        <span className="chip-classified hidden sm:inline-flex">Plan: {PLAN_LABEL[plan] ?? plan}</span>
        {streak > 1 && <span className="chip-warn hidden sm:inline-flex" title="Days in a row you've reviewed signals">🔥 {streak}-day streak</span>}
        <span className="ml-auto flex items-center gap-4 text-xs whitespace-nowrap">
          <span className="text-mission hidden sm:flex items-center gap-1.5"><span className="status-dot" /> Connected</span>
          <span className="text-muted">{clock} ET</span>
          <span className={session.cls}>{session.label}</span>
        </span>
        <Link href="/notifications" title="Notification center" className="relative text-base">
          🔔
          {unread > 0 && (
            <span className="absolute -top-1.5 -right-2 min-w-4 h-4 px-1 rounded-full bg-danger text-[10px] font-bold text-void flex items-center justify-center">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Link>
        {push !== "unsupported" && push !== "subscribed" && (
          <button onClick={togglePush} disabled={push === "denied"}
            title={push === "denied" ? "Push blocked in browser settings" : "Enable push notifications"}
            className="text-xs text-muted hover:text-intel whitespace-nowrap hidden sm:block">
            Enable push
          </button>
        )}
      </header>

      <div className="flex-1 md:flex">
        {/* sidebar — desktop only; mobile uses the bottom nav */}
        <aside className="hidden md:flex md:w-60 border-r border-line p-4 md:flex-col gap-1 md:sticky md:top-[45px] md:h-[calc(100vh-45px)]">
          <Link href="/dashboard" className="hud-title text-base whitespace-nowrap">
            Free <span className="text-mission">Agent</span>
          </Link>
          <div className="hidden md:block text-xs text-muted mb-4">Mission Control</div>

          <div className="hidden md:block card px-3 py-2.5 mb-4">
            <div className="label">Signed in as</div>
            <div className="font-semibold text-sm truncate">{callsign}</div>
            <div className="text-xs text-muted mt-0.5">{PLAN_LABEL[plan] ?? plan} plan</div>
          </div>

          {NAV.filter((n) => !n.admin || isAdmin).map((n) => {
            const active = pathname.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href}
                className={`flex items-center px-3 py-2 rounded-lg text-sm whitespace-nowrap ${
                  active
                    ? n.admin ? "bg-panel2 text-luna border border-luna/40" : "bg-panel2 text-intel border border-intel/40"
                    : "text-muted border border-transparent hover:text-ink hover:bg-panel"
                }`}>
                {n.label}
                {n.href === "/dashboard" && unread > 0 && <span className="ml-2 chip-danger">{unread}</span>}
              </Link>
            );
          })}

          <button onClick={async () => { await supabase().auth.signOut(); location.href = "/"; }}
            className="px-3 py-2 rounded-lg text-sm text-muted hover:text-danger text-left md:mt-auto whitespace-nowrap">
            Sign out
          </button>
        </aside>

        <main className="flex-1 p-4 pb-24 md:p-8 md:pb-8 max-w-6xl">{children}</main>
      </div>

      {/* mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-line bg-void/95 backdrop-blur flex">
        {[
          { href: "/dashboard", label: "Dashboard", icon: "📡" },
          { href: "/tradingview", label: "TradingView", icon: "📈" },
          { href: "/brokers", label: "Brokers", icon: "🏦" },
          { href: "/notifications", label: "Alerts", icon: "🔔" },
          { href: "/profile", label: "Profile", icon: "⚙️" },
        ].map((n) => {
          const active = pathname.startsWith(n.href);
          return (
            <Link key={n.href} href={n.href}
              className={`flex-1 flex flex-col items-center gap-0.5 py-2 text-[10px] ${active ? "text-intel" : "text-muted"}`}>
              <span className="text-base leading-none">{n.icon}</span>
              {n.label}
              {n.href === "/notifications" && unread > 0 && <span className="absolute mt-0 ml-6 h-2 w-2 rounded-full bg-danger" />}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
