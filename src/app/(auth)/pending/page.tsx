"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

export default function Pending() {
  const router = useRouter();
  const [status, setStatus] = useState<string>("pending");

  useEffect(() => {
    const check = async () => {
      const sb = supabase();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return router.push("/login");
      const { data } = await sb.from("profiles").select("status").eq("id", user.id).single();
      if (data?.status === "approved") router.push("/dashboard");
      else setStatus(data?.status ?? "pending");
    };
    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, [router]);

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="card p-8 max-w-md text-center">
        <div className="chip text-amber border-amber/40 bg-amber/10 mb-4">CLEARANCE {status.toUpperCase()}</div>
        <h1 className="font-bold text-2xl">Standing by for approval</h1>
        <p className="text-muted text-sm mt-3">
          {status === "disabled"
            ? "This account has been deactivated. Contact Free Agent Trader support."
            : "Your access request is with Free Agent command. You'll get an email the moment your dashboard unlocks. This page checks automatically."}
        </p>
        <button className="btn-neutral mt-6" onClick={async () => { await supabase().auth.signOut(); location.href = "/"; }}>Sign out</button>
      </div>
    </main>
  );
}
