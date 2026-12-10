"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ConfirmPasswordField,
  FormAlert,
  PasswordField,
  PasswordRules,
  Submit,
} from "@/components/auth/Fields";
import { useToast } from "@/components/ui";
import { auth, landingFor, saveSession } from "@/lib/session";

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Take the token out of the address bar so it isn't kept in history or shared by accident.
  useEffect(() => {
    if (token) window.history.replaceState(null, "", "/reset-password");
  }, [token]);

  if (!token) {
    return (
      <div className="auth-card">
        <p className="label text-scan">Password help</p>
        <h1 className="auth-title">This link isn&apos;t complete.</h1>
        <p className="auth-lead">Open the link from your email again, or ask for a new one.</p>
        <Link href="/forgot-password" className="u-btn u-btn-primary u-btn-lg u-btn-block mt-8">
          Send a new link
        </Link>
      </div>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (password.length < 8) return setErr("Use a password of at least 8 characters.");
    if (password !== confirm) return setErr("The two passwords don't match.");
    setBusy(true);
    try {
      const res = await auth.reset(token, password);
      saveSession(res);
      toast.success("Password saved. Your other devices were signed out.");
      router.push(landingFor(res));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <p data-reveal className="label text-scan">
        Password help
      </p>
      <h1 data-reveal className="auth-title" style={{ "--d": "80ms" } as React.CSSProperties}>
        Choose a new password.
      </h1>
      <p data-reveal className="auth-lead" style={{ "--d": "160ms" } as React.CSSProperties}>
        You&apos;ll be signed in here and signed out everywhere else.
      </p>
      <form onSubmit={submit} className="mt-8 grid gap-5" noValidate>
        <FormAlert>
          {err}
          {err.includes("expired") ? (
            <>
              {" "}
              <Link href="/forgot-password" className="font-semibold underline">
                Send a new link
              </Link>
            </>
          ) : null}
        </FormAlert>
        <div>
          <PasswordField
            label="New password"
            name="new-password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={72}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showStrength
          />
          <PasswordRules value={password} />
        </div>
        <ConfirmPasswordField
          label="Confirm new password"
          name="confirm-password"
          autoComplete="new-password"
          required
          maxLength={72}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          against={password}
        />
        <Submit busy={busy}>Save and sign in</Submit>
      </form>
    </div>
  );
}
