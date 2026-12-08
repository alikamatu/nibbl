"use client";

import { useEffect, useState } from "react";
import { staffApi, useCurrency, useStaff } from "@/components/dash/Shell";
import { API } from "@/lib/format";
import { money, when } from "@/lib/format";

type Order = { id: string; tableLabel: string; status: string; paymentStatus: string; total: number; createdAt: string; lines: { name: string; qty: number }[]; number: string };

const cols = ["new", "preparing", "ready", "served"] as const;

export default function OrdersPage() {
  const profile = useStaff();
  const currency = useCurrency();
  const [orders, setOrders] = useState<Order[]>([]);
  const [err, setErr] = useState("");
  async function load() {
    try { setOrders(await staffApi<Order[]>("/api/orders")); setErr(""); }
    catch (e) { setErr(e instanceof Error ? e.message : "That didn't go through."); }
  }
  useEffect(() => {
    void load();
    const es = new WebSocket(`${API.replace("http", "ws")}/api/ws?token=${localStorage.getItem("nibbl.staff.token") || ""}`);
    es.onmessage = () => void load();
    const t = setInterval(() => void load(), 5000);
    return () => { es.close(); clearInterval(t); };
  }, []);
  const role = profile?.staff.role;
  async function move(id: string, status: string) {
    await staffApi(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
    await load();
  }
  async function paid(id: string) {
    await staffApi(`/api/orders/${id}/mark-paid`, { method: "POST", body: "{}" });
    await load();
  }
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Live orders</h1>
      {err && <p className="mt-2 text-alert">{err}</p>}
      {orders.length === 0 && <p className="mt-6 text-slate">No orders yet. New orders will show up here.</p>}
      <div className="mt-6 grid gap-4 lg:grid-cols-4">
        {cols.map((status) => (
          <section key={status}>
            <h2 className="label text-slate">{status}</h2>
            <div className="mt-2 space-y-3">
              {orders.filter((o) => o.status === status).map((o) => (
                <article key={o.id} className="card p-4">
                  <div className="flex justify-between"><span className="font-heading text-lg font-bold">{o.tableLabel}</span><span className="money text-xs">{money(o.total, currency)}</span></div>
                  <p className="text-xs text-slate">{when(o.createdAt)} · {o.paymentStatus.replace("_", " ")}</p>
                  <ul className="mt-2 text-sm">{o.lines.map((l, i) => <li key={i}>{l.qty} × {l.name}</li>)}</ul>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {status === "new" && role !== "waiter" && <button className="btn btn-primary !px-3 !py-2 text-sm" onClick={() => move(o.id, "preparing")}>Start</button>}
                    {status === "preparing" && role !== "waiter" && <button className="btn btn-primary !px-3 !py-2 text-sm" onClick={() => move(o.id, "ready")}>Ready</button>}
                    {status === "ready" && role !== "kitchen" && <button className="btn btn-primary !px-3 !py-2 text-sm" onClick={() => move(o.id, "served")}>Served</button>}
                    {o.paymentStatus !== "paid" && role !== "kitchen" && <button className="btn btn-ghost !px-3 !py-2 text-sm" onClick={() => paid(o.id)}>Paid at counter</button>}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
