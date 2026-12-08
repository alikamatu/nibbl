"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { staffApi, useCurrency } from "@/components/dash/Shell";
import { money, when } from "@/lib/format";

type Customer = { id: string; name: string; phone: string; email: string; visitCount: number; totalSpend: number; lastVisit?: string; tags: string[]; favouriteName: string };

export default function CustomersPage() {
  const [rows, setRows] = useState<Customer[]>([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const currency = useCurrency();
  async function load(query = q) {
    try { setRows(await staffApi(`/api/customers?q=${encodeURIComponent(query)}`)); }
    catch (e) { setErr(e instanceof Error ? e.message : ""); }
  }
  useEffect(() => { void load(""); }, []);
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Customers</h1>
      <p className="text-slate">Guests who shared a number. Tags update from their visits.</p>
      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void load(); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or number" />
        <button className="btn btn-primary shrink-0">Search</button>
      </form>
      {err && <p className="mt-2 text-alert">{err}</p>}
      {rows.length === 0 && !err && <p className="mt-6 text-slate">No customers yet. Guests who sign up for a coupon will appear here.</p>}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="label text-slate"><tr><th className="py-2">Name</th><th>Number</th><th>Visits</th><th>Spend</th><th>Last visit</th><th>Tags</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-t border-mist">
                <td className="py-3"><Link className="font-semibold text-scan" href={`/dashboard/customers/${c.id}`}>{c.name || "Guest"}</Link><div className="text-xs text-slate">{c.favouriteName}</div></td>
                <td className="font-mono text-xs">{c.phone || c.email}</td>
                <td>{c.visitCount}</td>
                <td className="money">{money(c.totalSpend, currency)}</td>
                <td>{when(c.lastVisit)}</td>
                <td className="space-x-1">{c.tags.map((t) => <Tag key={t} name={t} />)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Tag({ name }: { name: string }) {
  const cls = name === "regular" ? "bg-lime text-midnight" : name === "lapsed" ? "bg-midnight text-white" : "bg-mist text-midnight";
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{name}</span>;
}
