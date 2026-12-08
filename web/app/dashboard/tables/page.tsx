"use client";

import { useEffect, useState } from "react";
import { staffApi } from "@/components/dash/Shell";
import { staffToken } from "@/lib/api";
import { API } from "@/lib/format";

type Table = { id: string; label: string; token: string; status: string; seats: number; branchId: string };
type Branch = { id: string; name: string };

export default function TablesPage() {
  const [tables, setTables] = useState<Table[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [label, setLabel] = useState("");
  const [branch, setBranch] = useState("");
  useEffect(() => {
    staffApi<Table[]>("/api/tables").then(setTables);
    staffApi<Branch[]>("/api/branches").then((b) => { setBranches(b); setBranch(b[0]?.id || ""); });
  }, []);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    await staffApi("/api/tables", { method: "POST", body: JSON.stringify({ label, branchId: branch, seats: 4 }) });
    setTables(await staffApi("/api/tables"));
    setLabel("");
  }
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Tables</h1>
      <p className="text-slate">Each table has a QR card. Print it and stand it where guests can scan.</p>
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {tables.map((t) => (
          <article key={t.id} className="overflow-hidden rounded-xl bg-midnight p-6 text-white">
            <Qr id={t.id} />
            <p className="mt-4 text-center font-heading text-2xl font-extrabold">Scan. Order. <span className="rounded bg-lime px-1 text-midnight">Nibbl.</span></p>
            <p className="mt-2 text-center font-mono text-sm">{t.label} · {t.status}</p>
            <p className="text-center text-sm text-mist">No app. No account.</p>
            <button className="btn btn-lime mt-4 w-full" onClick={() => download(`${API}/api/tables/${t.id}/card.pdf`, `${t.label}.pdf`)}>Print QR card</button>
          </article>
        ))}
      </div>
      <form onSubmit={add} className="mt-6 flex flex-wrap gap-2">
        <input className="max-w-xs" placeholder="Table name" value={label} onChange={(e) => setLabel(e.target.value)} />
        <select className="max-w-xs" value={branch} onChange={(e) => setBranch(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <button className="btn btn-primary">Add table</button>
      </form>
    </div>
  );
}

function Qr({ id }: { id: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "";
    fetch(`${API}/api/tables/${id}/qr.png`, { headers: { Authorization: `Bearer ${staffToken()}` } })
      .then((r) => r.blob())
      .then((b) => { url = URL.createObjectURL(b); setSrc(url); });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return src ? <img alt="" src={src} className="mx-auto h-40 w-40 rounded-lg bg-white p-2" /> : <div className="mx-auto h-40 w-40 rounded-lg bg-white" />;
}

async function download(url: string, name: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${staffToken()}` } });
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href; a.download = name; a.click();
  URL.revokeObjectURL(href);
}
