"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Button, EmptyState, Field, Input } from "@/components/ui";
import { IconChevronRight, IconReceipt } from "@/components/ui/icons";
import { api, ApiError } from "@/lib/api";
import { money, when } from "@/lib/format";

type Row = {
  number: string;
  linkToken?: string;
  restaurantName: string;
  total: number;
  currency?: string;
  createdAt: string;
  tableLabel: string;
};

/** A short-lived pass proving the number, kept for this tab only, so going
 *  to a receipt and back doesn't ask for another code. */
type Pass = { token: string; expiresAt: string; phone: string };
const PASS_KEY = "nibbl.receipts.pass";

function readPass(): Pass | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PASS_KEY) || "null") as Pass | null;
    return p && new Date(p.expiresAt).getTime() > Date.now() ? p : null;
  } catch {
    return null;
  }
}

const RESEND_SECONDS = 60;

export default function PastReceipts() {
  const [step, setStep] = useState<"phone" | "code" | "list">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);

  // Coming back from a receipt: reuse the pass while it lasts.
  useEffect(() => {
    const pass = readPass();
    if (!pass) return;
    setPhone(pass.phone);
    api<Row[]>("/api/guest/receipts", { token: pass.token })
      .then((r) => {
        setRows(r);
        setStep("list");
      })
      .catch(() => sessionStorage.removeItem(PASS_KEY));
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const message = (e: unknown) =>
    e instanceof Error ? e.message : "That didn't go through. Please try again.";

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (!phone.trim()) return setErr("Enter the number you gave the restaurant.");
    setErr("");
    setBusy(true);
    try {
      const res = await api<{ devCode?: string }>("/api/guest/receipts/code", {
        method: "POST",
        body: JSON.stringify({ phone: phone.trim() }),
      });
      if (res.devCode) setCode(res.devCode);
      setStep("code");
      setWait(RESEND_SECONDS);
    } catch (e) {
      setErr(message(e));
      // The server says how long to wait; keep the button off until then.
      if (e instanceof ApiError && e.status === 429) setWait(RESEND_SECONDS);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setErr("Enter the 6-digit code we texted you.");
    setErr("");
    setBusy(true);
    try {
      const res = await api<{ token: string; expiresAt: string; receipts: Row[] }>(
        "/api/guest/receipts/verify",
        { method: "POST", body: JSON.stringify({ phone: phone.trim(), code: code.trim() }) }
      );
      sessionStorage.setItem(
        PASS_KEY,
        JSON.stringify({ token: res.token, expiresAt: res.expiresAt, phone: phone.trim() })
      );
      setRows(res.receipts);
      setStep("list");
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    sessionStorage.removeItem(PASS_KEY);
    setRows(null);
    setCode("");
    setErr("");
    setStep("phone");
  }

  return (
    <PlainPage>
      <p className="label text-scan">Receipts</p>
      <h1 className="mt-3 font-heading text-[clamp(34px,9vw,48px)] font-bold leading-[1.02] tracking-[-0.045em]">
        Your past receipts.
      </h1>

      {step === "phone" ? (
        <>
          <p className="mt-3 text-[16px] leading-[25px] text-slate">
            Enter the phone number you gave at the table. We&apos;ll text you a code so only you can
            see your receipts.
          </p>
          <form onSubmit={sendCode} className="mt-6 grid gap-3" noValidate>
            <Field label="Phone number" error={err} srLabel>
              <Input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="024 000 0000"
                data-autofocus
              />
            </Field>
            <Button type="submit" size="lg" block loading={busy} disabled={wait > 0}>
              {wait > 0 ? `Try again in ${wait}s` : "Text me a code"}
            </Button>
          </form>
        </>
      ) : null}

      {step === "code" ? (
        <>
          <p className="mt-3 text-[16px] leading-[25px] text-slate">
            If <span className="font-semibold text-midnight">{phone.trim()}</span> has receipts with
            us, a 6-digit code is on its way. It expires in 10 minutes.
          </p>
          <form onSubmit={verify} className="mt-6 grid gap-3" noValidate>
            <Field label="Code" error={err} srLabel>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="6-digit code"
                className="font-mono tracking-[0.3em]"
                data-autofocus
              />
            </Field>
            <Button type="submit" size="lg" block loading={busy}>
              Show receipts
            </Button>
          </form>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[15px]">
            <button
              type="button"
              className="font-semibold text-scan hover:underline"
              onClick={startOver}
            >
              Use another number
            </button>
            <button
              type="button"
              className="font-semibold text-scan hover:underline disabled:text-slate disabled:no-underline"
              disabled={wait > 0 || busy}
              onClick={() => sendCode()}
            >
              {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
            </button>
          </div>
        </>
      ) : null}

      {step === "list" ? (
        <>
          <p className="mt-3 text-[16px] leading-[25px] text-slate">
            Receipts for <span className="font-semibold text-midnight">{phone}</span>.{" "}
            <button
              type="button"
              className="font-semibold text-scan hover:underline"
              onClick={startOver}
            >
              Not you?
            </button>
          </p>
          {rows && rows.length === 0 ? (
            <EmptyState className="mt-6" icon={<IconReceipt size={26} />} title="No receipts yet">
              Nothing for that number. Check it matches the one you gave the restaurant.
            </EmptyState>
          ) : null}
          {rows && rows.length > 0 ? (
            <ul className="u-surface dash-list mt-6 overflow-hidden">
              {rows.map((r) => (
                <li key={r.number}>
                  <Link
                    href={`/r/${r.linkToken || r.number}`}
                    className="u-row-hover flex items-center gap-3 p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{r.restaurantName}</p>
                      <p className="truncate text-[13px] text-slate">
                        {r.number} · {r.tableLabel} · {when(r.createdAt)}
                      </p>
                    </div>
                    <span className="money shrink-0 text-sm font-semibold">
                      {money(r.total, r.currency)}
                    </span>
                    <IconChevronRight size={18} className="shrink-0 text-slate" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          {err ? (
            <Alert tone="error" className="mt-4">
              {err}
            </Alert>
          ) : null}
        </>
      ) : null}
    </PlainPage>
  );
}
