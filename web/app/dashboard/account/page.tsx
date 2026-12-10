"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ConfirmPasswordField, PasswordRules } from "@/components/auth/Fields";
import { PageHeader, errText } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  Field,
  PasswordInput,
  Skeleton,
  Switch,
  useConfirm,
  useToast,
} from "@/components/ui";
import { auth, saveSession, type StaffAccount } from "@/lib/session";
import "@/components/auth/auth.css";
import { useAccess } from "@/lib/rbac";

const roleName: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  waiter: "Waiter",
  kitchen: "Kitchen",
};

function when(iso?: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function AccountPage() {
  const access = useAccess();
  const toast = useToast();
  const confirm = useConfirm();
  const [me, setMe] = useState<StaffAccount | null>(null);
  const [err, setErr] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [news, setNews] = useState(false);
  const [newsBusy, setNewsBusy] = useState(false);
  const [outBusy, setOutBusy] = useState(false);

  useEffect(() => {
    auth
      .account()
      .then((a) => {
        setMe(a);
        setNews(!!a.newsletter);
      })
      .catch((e) => setErr(errText(e)));
  }, []);

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwErr("");
    if (!current) return setPwErr("Enter your current password.");
    if (next.length < 8) return setPwErr("Use at least 8 characters for the new password.");
    if (next !== again) return setPwErr("The new passwords don't match.");
    setSaving(true);
    try {
      const res = await auth.changePassword(current, next);
      saveSession(res);
      setMe(res.staff);
      setCurrent("");
      setNext("");
      setAgain("");
      toast.success("Password changed. Your other devices were signed out.");
    } catch (e) {
      setPwErr(errText(e));
    } finally {
      setSaving(false);
    }
  }

  async function toggleNews(on: boolean) {
    setNews(on);
    setNewsBusy(true);
    try {
      const a = await auth.newsletter(on);
      setMe(a);
      toast.success(on ? "You'll get product news." : "You won't get product news.");
    } catch (e) {
      setNews(!on);
      toast.error(errText(e));
    } finally {
      setNewsBusy(false);
    }
  }

  async function signOutOthers() {
    const ok = await confirm({
      title: "Sign out of other devices?",
      body: "Every other phone, tablet and browser signed in to your account will need to sign in again. You'll stay signed in here.",
      confirm: "Sign out others",
    });
    if (!ok) return;
    setOutBusy(true);
    try {
      saveSession(await auth.logoutAll());
      toast.success("Signed out everywhere else.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setOutBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Your account"
        title="Account & security"
        description="Your sign-in details, password and email choices. These are yours alone, not the restaurant's."
      />
      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
        <div className="grid gap-6">
          <section className="u-surface u-surface-pad" aria-labelledby="who">
            <h2 id="who" className="dash-section-title">
              Signed in as
            </h2>
            {me ? (
              <ul className="dash-list mt-3">
                <li className="flex min-w-0 items-center justify-between gap-3 py-3">
                  <span className="text-slate">Name</span>
                  <span className="truncate font-semibold">{me.name}</span>
                </li>
                <li className="flex min-w-0 items-center justify-between gap-3 py-3">
                  <span className="text-slate">Email</span>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-semibold">{me.email}</span>
                    <Badge tone={me.emailVerified ? "green" : "amber"} dot>
                      {me.emailVerified ? "Confirmed" : "Not confirmed"}
                    </Badge>
                  </span>
                </li>
                <li className="flex min-w-0 items-center justify-between gap-3 py-3">
                  <span className="text-slate">Role</span>
                  <span className="font-semibold">
                    {access.roleName || roleName[me.role] || me.role}
                  </span>
                </li>
                {me.termsAcceptedAt ? (
                  <li className="flex min-w-0 items-center justify-between gap-3 py-3">
                    <span className="text-slate">Terms accepted</span>
                    <span className="font-semibold">{when(me.termsAcceptedAt)}</span>
                  </li>
                ) : null}
              </ul>
            ) : (
              <div className="mt-4 grid gap-3">
                <Skeleton className="h-6 w-2/3" />
                <Skeleton className="h-6 w-1/2" />
              </div>
            )}
            <p className="mt-4 text-sm text-slate">
              {me?.role === "owner"
                ? "To change your name or email, "
                : "To change your name or email, ask the restaurant owner, or "}
              <Link href="/support" className="font-semibold text-scan hover:underline">
                contact support
              </Link>
              .
            </p>
          </section>

          <section className="u-surface u-surface-pad" aria-labelledby="pw">
            <h2 id="pw" className="dash-section-title">
              Change password
            </h2>
            <p className="mt-1 text-sm text-slate">
              {me?.passwordChangedAt ? `Last changed ${when(me.passwordChangedAt)}. ` : ""}
              Changing it signs you out on every other device.
            </p>
            <form onSubmit={changePassword} className="mt-5 grid gap-5" noValidate>
              {/* Lets password managers pair the new password with this account. */}
              <input
                type="email"
                name="username"
                autoComplete="username"
                value={me?.email || ""}
                readOnly
                hidden
              />
              <Field label="Current password">
                <PasswordInput
                  autoComplete="current-password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                  maxLength={72}
                />
              </Field>
              <div>
                <Field label="New password">
                  <PasswordInput
                    autoComplete="new-password"
                    value={next}
                    onChange={(e) => setNext(e.target.value)}
                    maxLength={72}
                  />
                </Field>
                <PasswordRules value={next} email={me?.email} />
              </div>
              <ConfirmPasswordField
                label="Confirm new password"
                autoComplete="new-password"
                value={again}
                onChange={(e) => setAgain(e.target.value)}
                against={next}
                maxLength={72}
              />
              {pwErr ? <Alert tone="error">{pwErr}</Alert> : null}
              <Button
                type="submit"
                loading={saving}
                className="w-full sm:w-auto sm:justify-self-start"
              >
                Change password
              </Button>
            </form>
          </section>
        </div>

        <aside className="grid gap-6">
          <section className="u-surface u-surface-pad" aria-labelledby="mail">
            <h2 id="mail" className="dash-section-title">
              Emails from Nibbl
            </h2>
            <div className="mt-4">
              <Switch
                checked={news}
                disabled={!me || newsBusy}
                onChange={toggleNews}
                label="Product news and tips"
                description="About once a month."
              />
            </div>
            <p className="mt-3 text-sm text-slate">
              Security emails, like password changes, are always sent.
            </p>
          </section>

          <section className="u-surface u-surface-pad" aria-labelledby="devices">
            <h2 id="devices" className="dash-section-title">
              Devices
            </h2>
            <p className="mt-1 text-sm text-slate">
              Lost a phone, or signed in on a shared computer? End those sessions.
            </p>
            <Button variant="soft" block loading={outBusy} onClick={signOutOthers} className="mt-4">
              Sign out of other devices
            </Button>
          </section>
        </aside>
      </div>
    </>
  );
}
