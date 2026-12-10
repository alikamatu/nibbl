"use client";

import Link from "next/link";
import { useState } from "react";
import { Field, FormAlert, Submit } from "@/components/auth/Fields";
import { auth } from "@/lib/session";

export function ForgotForm() {
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [devLink, setDevLink] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErr("Enter the email you sign in with, like you@restaurant.com.");
      return;
    }
    setBusy(true);
    try {
      const res = await auth.forgot(email.trim());
      setDevLink(res.devLink || "");
      setSent(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="auth-card" role="status">
        <span className="auth-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" className="h-7 w-7">
            <path
              d="M4 7.5 12 13l8-5.5M5 19h14a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <h1 className="auth-title mt-8">Check your email.</h1>
        <p className="auth-lead">
          If <strong className="text-midnight">{email}</strong> has a Nibbl account, a link to
          choose a new password is on its way. It works once and expires in one hour.
        </p>
        {devLink ? (
          <div className="auth-dev">
            <p>
              <strong className="text-white">Development only.</strong> Email isn&apos;t connected
              here, so the link is shown instead. It never appears in production.
            </p>
            <a
              href={devLink.replace(/^https?:\/\/[^/]+/, "")}
              className="u-btn u-btn-lime u-btn-sm justify-self-start"
            >
              Open reset link
            </a>
          </div>
        ) : null}
        <div className="mt-8 flex flex-col gap-3 xs:flex-row">
          <Link href="/login" className="u-btn u-btn-primary u-btn-lg xs:flex-1">
            Back to sign in
          </Link>
          <button
            type="button"
            className="u-btn u-btn-white u-btn-lg xs:flex-1"
            onClick={() => setSent(false)}
          >
            Use another email
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-card">
      <p data-reveal className="label text-scan">
        Password help
      </p>
      <h1 data-reveal className="auth-title" style={{ "--d": "80ms" } as React.CSSProperties}>
        Forgot your password?
      </h1>
      <p data-reveal className="auth-lead" style={{ "--d": "160ms" } as React.CSSProperties}>
        Enter the email you sign in with. We&apos;ll send a link to choose a new password.
      </p>
      <form onSubmit={submit} className="mt-8 grid gap-5" noValidate>
        <FormAlert>{err}</FormAlert>
        <Field
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@restaurant.com"
        />
        <Submit busy={busy}>Send reset link</Submit>
      </form>
      <p className="auth-help">
        No longer have that inbox? <Link href="/support">Contact support</Link>
      </p>
      <p className="mt-8 text-center text-[15px] text-slate">
        Remembered it?{" "}
        <Link href="/login" className="font-semibold text-scan hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
