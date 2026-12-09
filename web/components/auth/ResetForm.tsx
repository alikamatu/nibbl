"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormAlert, PasswordField, Submit } from "@/components/auth/Fields";
import { auth, saveSession } from "@/lib/session";

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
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
      saveSession(await auth.reset(token, password));
      router.push("/dashboard");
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
        You&apos;ll be signed in as soon as it&apos;s saved.
      </p>
      <form onSubmit={submit} className="mt-8 grid gap-5">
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
        <PasswordField
          label="Confirm new password"
          name="confirm-password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={72}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <Submit busy={busy}>Save and sign in</Submit>
      </form>
    </div>
  );
}
