"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Field, FormAlert, PasswordField, Submit } from "@/components/auth/Fields";
import { auth, landingFor, saveSession } from "@/lib/session";

const reasons: Record<string, string> = {
  "signed-out": "You've been signed out. Sign in again to continue.",
  "password-changed": "Your password was changed. Sign in with the new one.",
};

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const notice = reasons[params.get("reason") || ""];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setLocked(false);
    if (!email.trim() || !password) {
      setErr("Enter your email and password.");
      return;
    }
    setBusy(true);
    try {
      const res = await auth.login(email.trim(), password);
      saveSession(res);
      router.push(landingFor(res, params.get("next")));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "That email and password don't match.";
      setErr(msg);
      setLocked(msg.startsWith("Too many"));
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <p data-reveal className="label text-scan">
        Staff sign in
      </p>
      <h1 data-reveal className="auth-title" style={{ "--d": "80ms" } as React.CSSProperties}>
        Welcome back.
      </h1>
      <p data-reveal className="auth-lead" style={{ "--d": "160ms" } as React.CSSProperties}>
        For the team at the restaurant. Guests never need a password.
      </p>

      <form onSubmit={submit} className="mt-8 grid gap-5" noValidate>
        {notice && !err ? <FormAlert tone="info">{notice}</FormAlert> : null}
        <FormAlert>
          {err}
          {locked ? (
            <>
              {" "}
              <Link href="/forgot-password" className="font-semibold underline">
                Reset it now
              </Link>
            </>
          ) : null}
        </FormAlert>
        <Field
          label="Email"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@restaurant.com"
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aside={
            <Link
              href="/forgot-password"
              className="text-sm font-semibold text-scan hover:underline"
            >
              Forgot password?
            </Link>
          }
        />
        <Submit busy={busy}>Sign in</Submit>
      </form>

      <p className="mt-8 text-center text-[15px] text-slate">
        New to Nibbl?{" "}
        <Link href="/signup" className="font-semibold text-scan hover:underline">
          Create an account
        </Link>
      </p>
      <p className="auth-help">
        Can&apos;t get in? <Link href="/support">Contact support</Link>
      </p>
    </div>
  );
}
