"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { staffApi, useCurrency } from "@/components/dash/Shell";
import { staffToken } from "@/lib/api";
import { API, money, when } from "@/lib/format";

type Rec = { id: string; number: string; tableLabel: string; guestName: string; total: number; createdAt: string; paymentMethod: string };

export default function ReceiptsPage() {
  const [rows, setRows] = useState<Rec[]>([]);
  const [q, setQ] = useState("");
  const currency = useCurrency();
  useEffect(() => { staffApi<Rec[]>("/api/receipts").then(setRows).catch(() => setRows([])); }, []);
  async function search(e: React.FormEvent) {
    e.preventDefault();
    setRows(await staffApi(`/api/receipts?q=${encodeURIComponent(q)}`));
  }
  async function resend(id: string) {
    await staffApi(`/api/receipts/${id}/resend`, { method: "POST", body: JSON.stringify({ channel: "sms" }) });
    alert("The receipt is on its way.");
  }
  const from = new Date(Date.now() - 30 * 86400000).toISOString();
  const to = new Date().toISOString();
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Receipts</h1>
      <div className="mt-3 flex flex-wrap gap-3">
        <button className="btn btn-ghost" onClick={() => download(`${API}/api/statements?format=csv&from=${from}&to=${to}`, "statement.csv")}>Export CSV</button>
        <button className="btn btn-ghost" onClick={() => download(`${API}/api/statements?format=pdf&from=${from}&to=${to}`, "statement.pdf")}>Export PDF</button>
      </div>
      <form onSubmit={search} className="mt-4 flex gap-2"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, table or name" /><button className="btn btn-primary">Search</button></form>
      <ul className="mt-4 space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="card flex flex-wrap items-center justify-between gap-2 p-3">
            <div><Link className="font-mono text-scan" href={`/r/${r.number}`}>{r.number}</Link><p className="text-sm text-slate">{r.guestName || "Guest"} · {r.tableLabel} · {when(r.createdAt)}</p></div>
            <div className="flex items-center gap-2"><span className="money">{money(r.total, currency)}</span><button className="btn btn-ghost !py-2" onClick={() => resend(r.id)}>Resend</button></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

async function download(url: string, name: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${staffToken()}` } });
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
  URL.revokeObjectURL(href);
}
