"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Field, FormAlert, Submit } from "@/components/auth/Fields";
import { Button, Sheet, useToast } from "@/components/ui";
import { IconCheckCircle, IconExternal, IconSend } from "@/components/ui/icons";
import {
  auth,
  clearSession,
  landingFor,
  readSession,
  saveSession,
  type StaffSession,
} from "@/lib/session";

const DEV_KEY = "nibbl.devVerifyLink";
const SENT_KEY = "nibbl.verifySentAt";

/** Seconds left before another link can be sent (the API allows one a minute). */
function cooldownLeft() {
  const at = Number(sessionStorage.getItem(SENT_KEY) || 0);
  return Math.max(0, 60 - Math.floor((Date.now() - at) / 1000));
}
function markSent() {
  sessionStorage.setItem(SENT_KEY, String(Date.now()));
}

/** Webmail shortcuts for the address's provider, or the two most common ones. */
function mailApps(email: string) {
  const d = email.split("@")[1]?.toLowerCase() || "";
  const gmail = { name: "Open Gmail", href: "https://mail.google.com/mail/u/0/#inbox" };
  const outlook = { name: "Open Outlook", href: "https://outlook.live.com/mail/0/inbox" };
  const yahoo = { name: "Open Yahoo Mail", href: "https://mail.yahoo.com" };
  if (d === "gmail.com" || d === "googlemail.com") return [gmail];
  if (/(outlook|hotmail|live|msn)\./.test(d)) return [outlook];
  if (d.startsWith("yahoo.") || d === "ymail.com") return [yahoo];
  return [gmail, outlook];
}

function MailBadge({ done }: { done?: boolean }) {
  return (
    <span className="auth-badge" aria-hidden="true">
      {done ? (
        <IconCheckCircle size={30} />
      ) : (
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
      )}
    </span>
  );
}

export function VerifyEmail({ token }: { token: string }) {
  return token ? <ConfirmLink token={token} /> : <CheckInbox />;
}

/** Opened from the email: spend the link, sign in, move on. */
function ConfirmLink({ token }: { token: string }) {
  const router = useRouter();
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  const [err, setErr] = useState("");
  const [next, setNext] = useState("/onboarding");
  const ran = useRef(false);

  useEffect(() => {
    // The link is a secret: take it out of the address bar and history.
    window.history.replaceState(null, "", "/verify-email");
    if (ran.current) return;
    ran.current = true;
    auth
      .verify(token)
      .then((res) => {
        saveSession(res);
        sessionStorage.removeItem(DEV_KEY);
        const to = landingFor(res);
        setNext(to);
        setState("done");
        setTimeout(() => router.push(to), 1600);
      })
      .catch((e) => {
        setErr(e instanceof Error ? e.message : "That link didn't work.");
        setState("failed");
      });
  }, [token, router]);

  if (state === "working") {
    return (
      <div className="auth-card" role="status" aria-live="polite">
        <span className="u-spinner u-spinner-lg text-scan" aria-hidden="true" />
        <h1 className="auth-title mt-8">Confirming your email…</h1>
      </div>
    );
  }
  if (state === "failed") {
    return (
      <div className="auth-card">
        <p className="label text-scan">Confirm your email</p>
        <h1 className="auth-title">That link didn&apos;t work.</h1>
        <p className="auth-lead">{err}</p>
        <div className="mt-8 grid gap-3">
          <Link href="/verify-email" className="u-btn u-btn-primary u-btn-lg u-btn-block">
            Send a new link
          </Link>
          <Link href="/login?next=/verify-email" className="u-btn u-btn-white u-btn-lg u-btn-block">
            Sign in
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="auth-card" role="status" aria-live="polite">
      <MailBadge done />
      <h1 className="auth-title mt-8">Email confirmed.</h1>
      <p className="auth-lead">
        {next === "/onboarding"
          ? "Next, let's set up your restaurant: logo, hours, tables and menu."
          : "You're all set."}
      </p>
      <Link href={next} className="u-btn u-btn-primary u-btn-lg u-btn-block mt-8">
        Continue
      </Link>
    </div>
  );
}

/** After signup or sign-in: wait for the link, resend it, or fix the address. */
function CheckInbox() {
  const router = useRouter();
  const toast = useToast();
  const [session, setSession] = useState<Omit<StaffSession, "token"> | null>(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [devLink, setDevLink] = useState("");
  const [editing, setEditing] = useState(false);

  const done = useCallback(
    (s: Pick<StaffSession, "staff" | "restaurant">) => {
      sessionStorage.removeItem(DEV_KEY);
      router.replace(landingFor(s));
    },
    [router]
  );

  useEffect(() => {
    const s = readSession();
    if (!s) {
      router.replace("/login?next=/verify-email");
      return;
    }
    if (s.staff.emailVerified) {
      done(s);
      return;
    }
    setSession(s);
    setWait(cooldownLeft());
    setDevLink(sessionStorage.getItem(DEV_KEY) || "");
  }, [router, done]);

  // Resend countdown.
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // Confirmed on another device or tab? Move on without a refresh.
  useEffect(() => {
    if (!session) return;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const me = await auth.me();
        if (me.staff.emailVerified) {
          const raw = localStorage.getItem("nibbl.staff.profile");
          if (raw) {
            const p = JSON.parse(raw);
            localStorage.setItem(
              "nibbl.staff.profile",
              JSON.stringify({
                ...p,
                staff: { ...p.staff, ...me.staff },
                restaurant: { ...p.restaurant, ...me.restaurant },
              })
            );
          }
          done({ staff: me.staff, restaurant: me.restaurant });
        }
      } catch {
        /* the api helper handles sign-outs */
      }
    };
    const t = setInterval(check, 5000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, [session, done]);

  async function resend() {
    setBusy(true);
    try {
      const res = await auth.resendVerification();
      if (res.devLink) {
        sessionStorage.setItem(DEV_KEY, res.devLink);
        setDevLink(res.devLink);
      }
      markSent();
      setWait(60);
      toast.success("A new link is on its way.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't go through.");
    } finally {
      setBusy(false);
    }
  }

  if (!session) {
    return (
      <div className="auth-card" aria-busy="true">
        <span className="u-spinner u-spinner-lg text-scan" aria-hidden="true" />
      </div>
    );
  }

  const email = session.staff.email;
  return (
    <div className="auth-card">
      <MailBadge />
      <h1 className="auth-title mt-8">Check your inbox.</h1>
      <p className="auth-lead">We sent a link to confirm your email to</p>
      <p className="mt-3">
        <span className="auth-email-chip">{email}</span>
      </p>
      <p className="auth-lead !mt-4 !text-[15px]">
        Open it on any device. This page moves on by itself once you&apos;ve confirmed. The link
        expires in 24 hours.
      </p>

      <div className="auth-mailapps mt-8">
        {mailApps(email).map((a) => (
          <a
            key={a.name}
            href={a.href}
            target="_blank"
            rel="noopener noreferrer"
            className="u-btn u-btn-primary"
          >
            {a.name}
            <IconExternal size={16} />
          </a>
        ))}
      </div>

      <div className="mt-3 grid gap-2 min-[420px]:grid-cols-2">
        <Button
          variant="soft"
          loading={busy}
          disabled={wait > 0}
          onClick={resend}
          leading={<IconSend size={16} />}
        >
          {wait > 0 ? `Resend in ${wait}s` : "Resend link"}
        </Button>
        <Button variant="soft" onClick={() => setEditing(true)}>
          Wrong email?
        </Button>
      </div>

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
            Open confirmation link
          </a>
        </div>
      ) : null}

      <p className="auth-help">
        No email after a few minutes? Check spam or promotions, or{" "}
        <Link href="/support">contact support</Link>.
      </p>
      <p className="auth-help !mt-3">
        <button
          type="button"
          className="font-semibold text-midnight hover:text-scan"
          onClick={() => {
            clearSession();
            router.replace("/login");
          }}
        >
          Sign out
        </button>
      </p>

      <ChangeEmail
        open={editing}
        current={email}
        onClose={() => setEditing(false)}
        onChanged={(res) => {
          saveSession(res);
          setSession(res);
          if (res.devLink) {
            sessionStorage.setItem(DEV_KEY, res.devLink);
            setDevLink(res.devLink);
          }
          markSent();
          setWait(60);
          setEditing(false);
          toast.success("Updated. We sent a new link to " + res.staff.email + ".");
        }}
      />
    </div>
  );
}

function ChangeEmail({
  open,
  current,
  onClose,
  onChanged,
}: {
  open: boolean;
  current: string;
  onClose: () => void;
  onChanged: (res: StaffSession) => void;
}) {
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setEmail(current);
      setErr("");
    }
  }, [open, current]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      onChanged(await auth.changeEmail(email.trim()));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Change your email"
      description="We'll send a new confirmation link there."
    >
      <form onSubmit={submit} className="grid gap-5" noValidate>
        <FormAlert>{err}</FormAlert>
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          data-autofocus
        />
        <Submit busy={busy}>Send link to this email</Submit>
      </form>
    </Sheet>
  );
}
