"use client";
import { useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const { error } = await supabase().auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}/reset-password`,
    });
    setBusy(false);
    if (error) return setError(error.message);
    setSent(true);
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="card p-8 w-full max-w-md">
        <h1 className="font-bold text-2xl">Reset Password</h1>
        <p className="text-muted text-sm mt-1">We&apos;ll email you a secure reset link.</p>
        {error && <div className="mt-4 text-danger text-sm border border-danger/40 bg-danger/10 rounded-lg p-3">{error}</div>}
        {sent ? (
          <div className="mt-6 text-mission text-sm border border-mission/40 bg-mission/10 rounded-lg p-3">
            Reset link sent — check your email, then follow the link to set a new password.
          </div>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4">
            <div><label className="label">Email</label><input className="input mt-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
            <button className="btn-approve w-full" disabled={busy}>Send reset link</button>
          </form>
        )}
        <p className="text-muted text-sm mt-6 text-center"><Link href="/login" className="text-mission">Back to login</Link></p>
      </div>
    </main>
  );
}
