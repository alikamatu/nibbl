"use client";

import { useEffect, useState } from "react";
import { staffApi, useCurrency } from "@/components/dash/Shell";
import { money } from "@/lib/format";

type Coupon = { id: string; name: string; kind: string; value: number; minSpend: number; quietOnly: boolean; active: boolean };
type Code = { id: string; code: string; offer: string; status: string; terms: string; guestProfileId?: string };

export default function CouponsPage() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [codes, setCodes] = useState<Code[]>([]);
  const [quiet, setQuiet] = useState("");
  const [form, setForm] = useState({ name: "Quiet afternoon", kind: "percent", value: 15, minSpend: 1000, quietOnly: true });
  const [err, setErr] = useState("");
  const currency = useCurrency();

  async function load() {
    const [c, codes] = await Promise.all([staffApi<Coupon[]>("/api/coupons"), staffApi<Code[]>("/api/coupon-codes")]);
    setCoupons(c); setCodes(codes);
  }
  useEffect(() => { load().catch((e) => setErr(e.message)); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      await staffApi("/api/coupons", { method: "POST", body: JSON.stringify({ ...form, oneTime: true, active: true }) });
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : ""); }
  }
  async function detect() {
    try {
      const win = await staffApi<{ label?: string; weekday: number; startMin: number; endMin: number }>("/api/quiet-hours/detect", { method: "POST", body: "{}" });
      setQuiet(win.label || `Weekday ${win.weekday}, ${win.startMin}–${win.endMin}`);
    } catch (e) { setErr(e instanceof Error ? e.message : ""); }
  }

  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Coupons</h1>
      <p className="text-slate">Percentage or a fixed amount, with an expiry, a minimum and one use.</p>
      {err && <p className="mt-2 text-alert">{err}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button className="btn btn-dark" onClick={detect}>Spot quiet hours</button>
        {quiet && <span className="rounded-md bg-lime px-3 py-1 text-sm text-midnight">{quiet}</span>}
      </div>
      <form onSubmit={create} className="card mt-4 grid gap-3 p-4 md:grid-cols-2">
        <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
          <option value="percent">Percentage</option>
          <option value="fixed">Fixed amount</option>
        </select>
        <input type="number" value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="w-auto" checked={form.quietOnly} onChange={(e) => setForm({ ...form, quietOnly: e.target.checked })} /> Quiet hours only</label>
        <button className="btn btn-primary md:col-span-2">Create coupon</button>
      </form>
      <h2 className="mt-8 font-heading text-2xl font-bold">Offers</h2>
      {coupons.length === 0 ? (
        <p className="card mt-3 p-4 text-slate">No offers yet. Use the form above to create one, then issue it when a guest comes back.</p>
      ) : (
        <ul className="mt-3 space-y-2">{coupons.map((c) => (
          <li key={c.id} className="card p-3">{c.name} · {c.kind === "percent" ? `${c.value}%` : money(c.value, currency)}{c.minSpend ? ` · min ${money(c.minSpend, currency)}` : ""}{c.quietOnly ? " · quiet hours" : ""}{c.active ? "" : " · paused"}</li>
        ))}</ul>
      )}
      <h2 className="mt-8 font-heading text-2xl font-bold">Issued codes</h2>
      <ul className="mt-3 grid gap-3 md:grid-cols-2">
        {codes.map((c) => (
          <li key={c.id} className="rounded-xl bg-scan p-4 text-white">
            <p className="text-sm">A little something for next time</p>
            <p className="font-heading text-3xl font-extrabold">{c.offer}</p>
            <p className="mt-2 font-mono">{c.code}</p>
            <p className="text-sm text-white/80">{c.terms} · {c.status}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
