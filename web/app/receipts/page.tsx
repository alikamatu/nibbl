"use client";

import Link from "next/link";
import { useState } from "react";
import { Logo } from "@/components/Logo";
import { api } from "@/lib/api";
import { money, when } from "@/lib/format";

export default function PastReceipts() {
  const [phone, setPhone] = useState("");
  const [rows, setRows] = useState<{ number: string; restaurantName: string; total: number; currency?: string; createdAt: string; tableLabel: string }[] | null>(null);
  const [err, setErr] = useState("");
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      setRows(await api(`/api/guest/receipts?phone=${encodeURIComponent(phone)}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    }
  }
  return (
    <main className="mx-auto max-w-md px-6 py-12">
      <Logo />
      <h1 className="mt-8 font-heading text-4xl font-extrabold">Past receipts</h1>
      <p className="mt-2 text-slate">Enter your number to see past receipts. No password needed.</p>
      <form onSubmit={go} className="mt-6 flex gap-2">
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+15550100012" />
        <button className="btn btn-primary shrink-0">Show</button>
      </form>
      {err && <p className="mt-3 text-alert">{err}</p>}
      <ul className="mt-6 space-y-3">
        {rows?.map((r) => (
          <li key={r.number}><Link className="card block p-4" href={`/r/${r.number}`}><span className="font-mono text-sm">{r.number}</span><br />{r.restaurantName} · {r.tableLabel}<br /><span className="text-slate">{when(r.createdAt)} · <span className="money">{money(r.total, r.currency)}</span></span></Link></li>
        ))}
        {rows && rows.length === 0 && <li>No receipts for that number yet.</li>}
      </ul>
    </main>
  );
}
