"use client";

import { useEffect, useState } from "react";
import { staffApi } from "@/components/dash/Shell";

type Staff = { id: string; name: string; email: string; role: string; active: boolean };
export default function StaffPage() {
  const [rows, setRows] = useState<Staff[]>([]);
  const [form, setForm] = useState({ name: "", email: "", password: "nibbl-demo", role: "waiter" });
  const [err, setErr] = useState("");
  async function load() { setRows(await staffApi("/api/staff")); }
  useEffect(() => { load().catch((e) => setErr(e.message)); }, []);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try { await staffApi("/api/staff", { method: "POST", body: JSON.stringify(form) }); setForm({ ...form, name: "", email: "" }); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : ""); }
  }
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Staff</h1>
      <p className="text-slate">Owner, manager, waiter and kitchen each see their own view.</p>
      {err && <p className="text-alert">{err}</p>}
      <ul className="mt-4 space-y-2">{rows.map((s) => <li key={s.id} className="card p-3">{s.name} · {s.email} · <span className="label">{s.role}</span></li>)}</ul>
      <form onSubmit={add} className="card mt-4 grid gap-2 p-4">
        <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="manager">Manager</option><option value="waiter">Waiter</option><option value="kitchen">Kitchen</option><option value="owner">Owner</option>
        </select>
        <button className="btn btn-primary">Add staff</button>
      </form>
    </div>
  );
}
