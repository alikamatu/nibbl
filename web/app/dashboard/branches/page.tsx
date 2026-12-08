"use client";

import { useEffect, useState } from "react";
import { staffApi } from "@/components/dash/Shell";
import { staffToken } from "@/lib/api";
import { API } from "@/lib/format";

type Branch = { id: string; name: string; address: string };
type Table = { id: string; label: string; token: string; branchId: string; status: string };

export default function BranchesPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [draft, setDraft] = useState<Record<string, Branch>>({});
  const [form, setForm] = useState({ name: "", address: "" });
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  async function load() {
    const [b, t] = await Promise.all([staffApi<Branch[]>("/api/branches"), staffApi<Table[]>("/api/tables")]);
    setBranches(b);
    setTables(t);
    const next: Record<string, Branch> = {};
    b.forEach((row) => { next[row.id] = { ...row }; });
    setDraft(next);
  }
  useEffect(() => { load().catch((e) => setErr(e.message)); }, []);

  async function save(id: string) {
    setErr(""); setMsg("");
    try {
      await staffApi(`/api/branches/${id}`, { method: "PATCH", body: JSON.stringify({ name: draft[id].name, address: draft[id].address }) });
      setMsg("Branch saved.");
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "That didn't go through. Please try again."); }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setMsg("");
    try {
      await staffApi("/api/branches", { method: "POST", body: JSON.stringify(form) });
      setForm({ name: "", address: "" });
      setMsg("Branch added.");
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "That didn't go through. Please try again."); }
  }
  async function card(id: string, label: string) {
    const res = await fetch(`${API}/api/tables/${id}/card.pdf`, { headers: { Authorization: `Bearer ${staffToken()}` } });
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href; a.download = `${label}.pdf`; a.click();
    URL.revokeObjectURL(href);
  }

  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Branches</h1>
      <p className="text-slate">Each branch has its own tables. A second branch is part of Pro.</p>
      {err && <p className="mt-3 text-alert">{err}</p>}
      {msg && <p className="mt-3 rounded-md bg-lime px-3 py-2 text-midnight">{msg}</p>}
      <div className="mt-6 space-y-4">
        {branches.map((b) => (
          <article key={b.id} className="card p-5">
            <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
              <label className="text-sm">Name
                <input className="mt-1" value={draft[b.id]?.name || ""} onChange={(e) => setDraft({ ...draft, [b.id]: { ...draft[b.id], name: e.target.value } })} />
              </label>
              <label className="text-sm">Address
                <input className="mt-1" value={draft[b.id]?.address || ""} onChange={(e) => setDraft({ ...draft, [b.id]: { ...draft[b.id], address: e.target.value } })} />
              </label>
              <button className="btn btn-primary self-end" onClick={() => save(b.id)}>Save</button>
            </div>
            <ul className="mt-4 space-y-2">
              {tables.filter((t) => t.branchId === b.id).map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2">
                  <span><span className="font-heading font-bold">{t.label}</span> <span className="text-sm text-slate">{t.status}</span></span>
                  <span className="flex gap-2">
                    <a className="btn btn-ghost !px-3 !py-2 text-sm" href={`/t/${t.token}`}>Menu</a>
                    <button className="btn btn-ghost !px-3 !py-2 text-sm" onClick={() => card(t.id, t.label)}>QR card</button>
                  </span>
                </li>
              ))}
              {tables.filter((t) => t.branchId === b.id).length === 0 && <li className="text-sm text-slate">No tables at this branch yet. Add them under Tables.</li>}
            </ul>
          </article>
        ))}
        {branches.length === 0 && <p className="card p-4 text-slate">No branches yet. Add the first one below.</p>}
      </div>
      <form onSubmit={add} className="card mt-6 grid gap-3 p-5 md:grid-cols-[1fr_1fr_auto]">
        <input placeholder="Branch name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        <button className="btn btn-dark">Add branch</button>
      </form>
    </div>
  );
}
