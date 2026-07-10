"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

export default function ResetPassword() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Supabase recovery link signs the user in with a temporary session
    supabase().auth.getSession().then(({ data: { session } }) => {
      if (!session) setError("Reset link invalid or expired. Request a new one from the login page.");
      setReady(true);
    });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) return setError("Passwords do not match");
    setBusy(true); setError("");
    const { error } = await supabase().auth.updateUser({ password });
    setBusy(false);
    if (error) return setError(error.message);
    router.push("/dashboard");
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <div className="card p-8 w-full max-w-md">
        <h1 className="font-bold text-2xl">Set New Password</h1>
        {error && <div className="mt-4 text-danger text-sm border border-danger/40 bg-danger/10 rounded-lg p-3">{error}</div>}
        {ready && (
          <form onSubmit={submit} className="mt-6 space-y-4">
            <div><label className="label">New password</label><input className="input mt-1" type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
            <div><label className="label">Confirm password</label><input className="input mt-1" type="password" minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></div>
            <button className="btn-approve w-full" disabled={busy}>Update password</button>
          </form>
        )}
      </div>
    </main>
  );
}
