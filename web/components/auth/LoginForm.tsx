"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Field, FormAlert, PasswordField, Submit } from "@/components/auth/Fields";
import { auth, safeNext, saveSession } from "@/lib/session";

const showDemo = process.env.NEXT_PUBLIC_SHOW_DEMO_LOGIN !== "false";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      saveSession(await auth.login(email, password));
      router.push(safeNext(params.get("next")));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That email and password don't match.");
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

      <form onSubmit={submit} className="mt-8 grid gap-5" noValidate={false}>
        <FormAlert>{err}</FormAlert>
        <Field
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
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

      {showDemo ? (
        <div className="demo-box">
          <div>
            <p className="font-semibold">Trying Nibbl?</p>
            <p className="text-sm text-slate">
              Sign in as the owner of the sample restaurant, Olive &amp; Oak.
            </p>
          </div>
          <button
            type="button"
            className="u-btn u-btn-white u-btn-sm"
            onClick={() => {
              setEmail("owner@oliveandoak.test");
              setPassword("nibbl-demo");
            }}
          >
            Use demo account
          </button>
        </div>
      ) : null}

      <p className="mt-8 text-center text-[15px] text-slate">
        New to Nibbl?{" "}
        <Link href="/signup" className="font-semibold text-scan hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}
