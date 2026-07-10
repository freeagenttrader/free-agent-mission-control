"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [magicSent, setMagicSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function loginPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const { error } = await supabase().auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) return setError(error.message);
    router.push("/dashboard");
  }

  async function loginMagic() {
    setBusy(true); setError("");
    const { error } = await supabase().auth.signInWithOtp({ email, options: { emailRedirectTo: `${location.origin}/dashboard` } });
    setBusy(false);
    if (error) return setError(error.message);
    setMagicSent(true);
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="card p-8 w-full max-w-md">
        <h1 className="font-bold text-2xl">Agent Login</h1>
        <p className="text-muted text-sm mt-1">Welcome back to Mission Control.</p>
        {error && <div className="mt-4 text-danger text-sm border border-danger/40 bg-danger/10 rounded-lg p-3">{error}</div>}
        {magicSent && <div className="mt-4 text-mission text-sm border border-mission/40 bg-mission/10 rounded-lg p-3">Magic link sent — check your email.</div>}
        <form onSubmit={loginPassword} className="mt-6 space-y-4">
          <div><label className="label">Email</label><input className="input mt-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
          <div><label className="label">Password</label><input className="input mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <button className="btn-approve w-full" disabled={busy}>Log In</button>
          <button type="button" className="btn-neutral w-full" disabled={busy || !email} onClick={loginMagic}>Email me a magic link</button>
        </form>
        <p className="text-muted text-sm mt-6 text-center">
          <Link href="/forgot-password" className="text-muted hover:text-ink">Forgot password?</Link>
          {" · "}No clearance yet? <Link href="/signup" className="text-mission">Request access</Link>
        </p>
      </div>
    </main>
  );
}
