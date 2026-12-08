"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { staffApi, useCurrency } from "@/components/dash/Shell";
import { money, when } from "@/lib/format";

export default function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{ customer: { name: string; phone: string; tags: string[]; visitCount: number; totalSpend: number; favouriteName: string; consent: boolean }; orders: { number: string; total: number; createdAt: string; tableLabel: string }[] } | null>(null);
  const [tag, setTag] = useState("");
  const currency = useCurrency();
  useEffect(() => { staffApi<typeof data>(`/api/customers/${id}`).then(setData).catch(() => setData(null)); }, [id]);
  if (!data) return <p>Opening the customer…</p>;
  async function addTag(e: React.FormEvent) {
    e.preventDefault();
    const tags = Array.from(new Set([...(data?.customer.tags || []), tag]));
    const customer = await staffApi<NonNullable<typeof data>["customer"]>(`/api/customers/${id}`, { method: "PATCH", body: JSON.stringify({ tags }) });
    setData({ ...data!, customer });
    setTag("");
  }
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">{data.customer.name || "Guest"}</h1>
      <p className="font-mono text-sm text-slate">{data.customer.phone}</p>
      <p className="mt-2">{data.customer.visitCount} visits · <span className="money">{money(data.customer.totalSpend, currency)}</span> · Favourite {data.customer.favouriteName || "—"}</p>
      <p className="mt-1 text-sm">{data.customer.consent ? "Happy to hear from you." : "Asked not to be contacted."}</p>
      <form onSubmit={addTag} className="mt-4 flex gap-2"><input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Add a tag" /><button className="btn btn-primary">Save tag</button></form>
      <h2 className="mt-8 font-heading text-2xl font-bold">Visit history</h2>
      <ul className="mt-3 space-y-2">{data.orders.map((o) => <li key={o.number} className="card p-3">{o.tableLabel} · {when(o.createdAt)} · <span className="money">{money(o.total, currency)}</span></li>)}</ul>
    </div>
  );
}
