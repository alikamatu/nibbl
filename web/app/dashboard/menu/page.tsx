"use client";

import { useEffect, useState } from "react";
import { staffApi, useCurrency } from "@/components/dash/Shell";
import { money } from "@/lib/format";

type Cat = { id: string; name: string; sort: number };
type Item = { id: string; categoryId: string; name: string; description: string; price: number; soldOut: boolean; photoUrl: string; active: boolean };

export default function MenuManager() {
  const [cats, setCats] = useState<Cat[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("0");
  const [cat, setCat] = useState("");
  const [err, setErr] = useState("");
  const currency = useCurrency();

  async function load() {
    const [c, i] = await Promise.all([staffApi<Cat[]>("/api/categories"), staffApi<Item[]>("/api/items")]);
    setCats(c); setItems(i); if (!cat && c[0]) setCat(c[0].id);
  }
  useEffect(() => { load().catch((e) => setErr(e.message)); }, []);

  async function toggle(item: Item) {
    await staffApi(`/api/items/${item.id}`, { method: "PATCH", body: JSON.stringify({ ...item, soldOut: !item.soldOut, active: true }) });
    await load();
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    await staffApi("/api/items", { method: "POST", body: JSON.stringify({ categoryId: cat, name, price: Math.round(Number(price) * 100), description: "", soldOut: false, modifiers: [], sort: 9, active: true }) });
    setName(""); await load();
  }
  async function photo(id: string, file: File) {
    const body = new FormData();
    body.append("file", file);
    await staffApi(`/api/items/${id}/photo`, { method: "POST", body });
    await load();
  }

  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Menu</h1>
      <p className="text-slate">Categories, prices, photos and what is sold out for today.</p>
      {err && <p className="mt-2 text-alert">{err}</p>}
      <div className="mt-6 grid gap-6 lg:grid-cols-[220px_1fr]">
        <aside className="card p-4">
          <p className="label text-slate">Categories</p>
          <ul className="mt-2 space-y-1">{cats.map((c) => <li key={c.id}><button className={c.id === cat ? "font-semibold text-scan" : ""} onClick={() => setCat(c.id)}>{c.name}</button></li>)}</ul>
        </aside>
        <div>
          <ul className="space-y-3">
            {items.filter((i) => !cat || i.categoryId === cat).map((item) => (
              <li key={item.id} className="card flex items-center gap-4 p-4">
                <div className="h-16 w-16 overflow-hidden rounded-lg bg-mist">{item.photoUrl && <img src={item.photoUrl} alt="" className="h-full w-full object-cover" />}</div>
                <div className="flex-1">
                  <p className="font-heading text-lg font-bold">{item.name}</p>
                  <p className="text-sm"><span className="money">{money(item.price, currency)}</span>{item.soldOut ? " · Sold out for today" : ""}</p>
                </div>
                <label className="text-sm text-scan">Photo<input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && photo(item.id, e.target.files[0])} /></label>
                <button className="btn btn-ghost !px-3 !py-2 text-sm" onClick={() => toggle(item)}>{item.soldOut ? "Back on" : "Sold out"}</button>
              </li>
            ))}
          </ul>
          <form onSubmit={add} className="card mt-4 grid gap-2 p-4 md:grid-cols-[1fr_120px_auto]">
            <input placeholder="New item" value={name} onChange={(e) => setName(e.target.value)} />
            <input placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} />
            <button className="btn btn-primary">Add item</button>
          </form>
        </div>
      </div>
    </div>
  );
}
