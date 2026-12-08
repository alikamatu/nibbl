"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Logo } from "@/components/Logo";
import { api } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("owner@oliveandoak.test");
  const [password, setPassword] = useState("nibbl-demo");
  const [err, setErr] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      const res = await api<{ token: string; staff: { role: string; name: string }; restaurant: { id: string; name: string; plan: string } }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      localStorage.setItem("nibbl.staff.token", res.token);
      localStorage.setItem("nibbl.staff.profile", JSON.stringify(res));
      router.push("/dashboard");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That email and password don't match.");
    }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <Logo />
      <h1 className="mt-8 font-heading text-4xl font-extrabold">Staff sign in</h1>
      <p className="mt-2 text-slate">For the team at the restaurant. Guests never need a password.</p>
      <form onSubmit={submit} className="mt-6 grid gap-3">
        <label><span className="label text-slate">Email</span><input className="mt-1" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label><span className="label text-slate">Password</span><input className="mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {err && <p className="text-alert">{err}</p>}
        <button className="btn btn-primary">Sign in</button>
      </form>
      <p className="mt-6 text-sm text-slate">Sample sign-in for Olive & Oak uses the password nibbl-demo. Owner, manager, waiter and kitchen are separate emails on the same domain pattern: owner@oliveandoak.test.</p>
    </main>
  );
}
