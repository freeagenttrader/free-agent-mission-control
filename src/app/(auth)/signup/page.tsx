"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default function Signup() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const { error } = await supabase().auth.signUp({
      email, password,
      options: { data: { invite_code: invite || null } },
    });
    setBusy(false);
    if (error) return setError(error.message);
    router.push("/pending");
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="card p-8 w-full max-w-md">
        <h1 className="font-bold text-2xl">Request Access</h1>
        <p className="text-muted text-sm mt-1">Create your account. An admin approves new agents before the dashboard unlocks.</p>
        {error && <div className="mt-4 text-danger text-sm border border-danger/40 bg-danger/10 rounded-lg p-3">{error}</div>}
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div><label className="label">Email</label><input className="input mt-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
          <div><label className="label">Password</label><input className="input mt-1" type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
          <div><label className="label">Invite code (optional)</label><input className="input mt-1" value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="Have a code? Skip the waitlist." /></div>
          <button className="btn-approve w-full" disabled={busy}>Create Account</button>
        </form>
        <p className="text-muted text-xs mt-4">By creating an account you acknowledge that trading involves substantial risk and that Mission Control provides decision support, not financial advice.</p>
        <p className="text-muted text-sm mt-4 text-center">Already cleared? <Link href="/login" className="text-mission">Log in</Link></p>
      </div>
    </main>
  );
}
