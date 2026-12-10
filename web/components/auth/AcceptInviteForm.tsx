"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ConfirmPasswordField,
  FormAlert,
  PasswordField,
  PasswordRules,
} from "@/components/auth/Fields";
import { Button, Checkbox, useToast } from "@/components/ui";
import { IconInfo } from "@/components/ui/icons";
import { buildGuestThemeVars, resolveBrandTheme } from "@/lib/brandTheme";
import { auth, landingFor, saveSession, type InviteView } from "@/lib/session";

export function AcceptInviteForm({ token }: { token: string }) {
  const router = useRouter();
  const toast = useToast();
  const [invite, setInvite] = useState<InviteView | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [loading, setLoading] = useState(Boolean(token));

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [newsletter, setNewsletter] = useState(false);
  const [err, setErr] = useState("");
  const [termsErr, setTermsErr] = useState("");
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    if (!token) return;
    // Strip the secret token from the address bar so it isn't kept in history or shared.
    window.history.replaceState(null, "", "/invite");
    if (loaded.current) return;
    loaded.current = true;
    auth
      .invite(token)
      .then((v) => {
        setInvite(v);
        setLoadErr("");
      })
      .catch((e) => {
        setLoadErr(
          e instanceof Error
            ? e.message
            : "This invitation has expired or was already used. Ask whoever invited you to send a new one."
        );
      })
      .finally(() => setLoading(false));
  }, [token]);

  if (!token) {
    return (
      <div className="auth-card">
        <p className="label text-scan">Team invitation</p>
        <h1 className="auth-title">This link isn&apos;t complete.</h1>
        <p className="auth-lead">
          Open the invitation link from your email again, or ask your manager to resend it.
        </p>
        <Link href="/login" className="u-btn u-btn-primary u-btn-lg u-btn-block mt-8">
          Go to sign in
        </Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="auth-card" role="status" aria-live="polite">
        <span className="u-spinner u-spinner-lg text-scan" aria-hidden="true" />
        <h1 className="auth-title mt-8">Opening your invitation…</h1>
      </div>
    );
  }

  if (loadErr || !invite) {
    return (
      <div className="auth-card">
        <p className="label text-scan">Team invitation</p>
        <h1 className="auth-title">This invitation isn&apos;t active.</h1>
        <p className="auth-lead">
          {loadErr || "It may have expired, been cancelled, or already been used."}
        </p>
        <div className="mt-8 grid gap-3">
          <Link href="/login" className="u-btn u-btn-primary u-btn-lg u-btn-block">
            Already joined? Sign in
          </Link>
          <Link href="/forgot-password" className="u-btn u-btn-white u-btn-lg u-btn-block">
            Request a fresh link
          </Link>
        </div>
      </div>
    );
  }

  const themeVars = buildGuestThemeVars({
    brandColor: invite.brandColor,
    brandAccent: invite.brandAccent,
    brandSurface: invite.brandSurface,
  });
  const resolved = resolveBrandTheme(invite);
  const first = invite.name.trim().split(/\s+/)[0] || "there";
  const initial = (invite.restaurant.trim().charAt(0) || "N").toUpperCase();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setTermsErr("");
    if (password.length < 8) {
      setErr("Use a password of at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setErr("The two passwords don't match.");
      return;
    }
    if (!acceptTerms) {
      setTermsErr("Accept the terms to join the team.");
      return;
    }
    setBusy(true);
    try {
      const res = await auth.acceptInvite(token, { password, acceptTerms, newsletter });
      saveSession(res);
      toast.success(`Welcome to ${invite?.restaurant || "the team"}.`);
      router.push(landingFor(res));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth-card" style={themeVars}>
      {/* Restaurant brand header */}
      <div className="mb-6 flex items-center gap-3.5">
        {invite.logoUrl ? (
          <img
            src={invite.logoUrl}
            alt={`${invite.restaurant} logo`}
            width={52}
            height={52}
            className="h-[52px] w-[52px] shrink-0 rounded-[16px] border border-[rgba(11,31,51,0.08)] bg-white object-cover shadow-[var(--ui-shadow-1)]"
          />
        ) : (
          <span
            className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-[16px] font-heading text-xl font-bold shadow-[var(--ui-shadow-1)]"
            style={{
              background: resolved.primary,
              color: "var(--brand-primary-fg)",
            }}
            aria-hidden="true"
          >
            {initial}
          </span>
        )}
        <div className="min-w-0">
          <span
            className="inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em]"
            style={{
              background: "var(--brand-primary-soft)",
              color: "var(--brand-primary-text)",
            }}
          >
            {invite.role}
          </span>
          <p className="mt-1 truncate font-heading text-[18px] font-bold leading-tight tracking-tight text-midnight">
            {invite.restaurant}
          </p>
        </div>
      </div>

      <h1 data-reveal className="auth-title" style={{ "--d": "80ms" } as React.CSSProperties}>
        Welcome, {first}.
      </h1>
      <p data-reveal className="auth-lead" style={{ "--d": "140ms" } as React.CSSProperties}>
        {invite.invitedBy ? `${invite.invitedBy} invited you` : "You've been invited"} to join{" "}
        <strong className="font-semibold text-midnight">{invite.restaurant}</strong>. Choose your
        own password to activate your account.
      </p>

      <div className="mt-4">
        <span className="auth-email-chip">{invite.email}</span>
      </div>

      <form onSubmit={submit} className="mt-7 grid gap-5" noValidate>
        <FormAlert>{err}</FormAlert>

        <div>
          <PasswordField
            label="Choose a password"
            name="new-password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={72}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showStrength
          />
          <PasswordRules value={password} email={invite.email} />
        </div>

        <ConfirmPasswordField
          label="Confirm password"
          name="confirm-password"
          autoComplete="new-password"
          required
          maxLength={72}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          against={password}
        />

        <div className="grid gap-2">
          <div className="auth-consent" data-invalid={!!termsErr}>
            <Checkbox
              name="accept-terms"
              checked={acceptTerms}
              aria-invalid={!!termsErr}
              aria-describedby={termsErr ? "invite-terms-error" : undefined}
              onChange={(on) => {
                setAcceptTerms(on);
                if (on) setTermsErr("");
              }}
              label={
                <>
                  I agree to the{" "}
                  <Link href="/terms" target="_blank" rel="noopener">
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link href="/privacy" target="_blank" rel="noopener">
                    Privacy Policy
                  </Link>
                  .
                </>
              }
            />
            <Checkbox
              name="newsletter"
              checked={newsletter}
              onChange={setNewsletter}
              label="Send me product news and tips"
              description="About once a month. Unsubscribe any time."
            />
          </div>
          {termsErr ? (
            <p id="invite-terms-error" className="u-error" role="alert">
              {termsErr}
            </p>
          ) : null}
        </div>

        <Button
          type="submit"
          size="lg"
          block
          loading={busy}
          style={{
            background: "var(--brand-primary)",
            color: "var(--brand-primary-fg)",
            boxShadow: "var(--brand-primary-shadow)",
          }}
        >
          Join {invite.restaurant}
        </Button>

        <p className="auth-note">
          <IconInfo size={16} />
          Your password is stored with a one-way hash. Nobody at {invite.restaurant} or Nibbl can
          read it.
        </p>
      </form>
    </div>
  );
}
