"use client";

import Link from "next/link";
import { useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Button, EmptyState, Field, Input } from "@/components/ui";
import { IconChevronRight, IconReceipt } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { money, when } from "@/lib/format";

type Row = {
  number: string;
  restaurantName: string;
  total: number;
  currency?: string;
  createdAt: string;
  tableLabel: string;
};

export default function PastReceipts() {
  const [phone, setPhone] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim()) return setErr("Enter the number you gave the restaurant.");
    setErr("");
    setBusy(true);
    try {
      setRows(await api<Row[]>(`/api/guest/receipts?phone=${encodeURIComponent(phone.trim())}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <PlainPage>
      <p className="label text-scan">Receipts</p>
      <h1 className="mt-3 font-heading text-[clamp(34px,9vw,48px)] font-bold leading-[1.02] tracking-[-0.045em]">
        Your past receipts.
      </h1>
      <p className="mt-3 text-[16px] leading-[25px] text-slate">
        Enter the phone number you gave at the table. No password needed.
      </p>
      <form onSubmit={go} className="mt-6 grid gap-3" noValidate>
        <Field label="Phone number" error={err} srLabel>
          <Input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+233 24 000 0000"
          />
        </Field>
        <Button type="submit" size="lg" block loading={busy}>
          Show receipts
        </Button>
      </form>
      {rows && rows.length === 0 ? (
        <EmptyState className="mt-6" icon={<IconReceipt size={26} />} title="No receipts yet">
          Nothing for that number. Check it matches the one you gave the restaurant.
        </EmptyState>
      ) : null}
      {rows && rows.length > 0 ? (
        <ul className="u-surface dash-list mt-6 overflow-hidden">
          {rows.map((r) => (
            <li key={r.number}>
              <Link href={`/r/${r.number}`} className="u-row-hover flex items-center gap-3 p-4">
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
      {err && rows ? (
        <Alert tone="error" className="mt-4">
          {err}
        </Alert>
      ) : null}
    </PlainPage>
  );
}
