"use client";

import { useEffect, useState } from "react";
import { staffApi } from "@/components/dash/Shell";
import { when } from "@/lib/format";

type Call = { id: string; tableLabel: string; reason: string; status: string; createdAt: string; responseSeconds: number };
export default function CallsPage() {
  const [data, setData] = useState<{ calls: Call[]; averageResponseSeconds: number }>({ calls: [], averageResponseSeconds: 0 });
  async function load() { setData(await staffApi("/api/calls")); }
  useEffect(() => { void load(); const t = setInterval(() => void load(), 4000); return () => clearInterval(t); }, []);
  async function act(id: string, done: boolean) {
    await staffApi(`/api/calls/${id}/${done ? "done" : "ack"}`, { method: "POST", body: "{}" });
    await load();
  }
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Waiter calls</h1>
      <p className="text-slate">Average response {data.averageResponseSeconds ? `${data.averageResponseSeconds}s` : "—"} over the last 7 days.</p>
      {data.calls.length === 0 && <p className="mt-6 text-slate">No calls right now.</p>}
      <ul className="mt-4 space-y-3">
        {data.calls.map((c) => (
          <li key={c.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div><p className="font-heading text-lg font-bold">{c.tableLabel}</p><p className="text-sm capitalize">{c.reason} · {c.status} · {when(c.createdAt)}</p></div>
            <div className="flex gap-2">
              {c.status === "open" && <button className="btn btn-primary !py-2" onClick={() => act(c.id, false)}>On my way</button>}
              {c.status !== "done" && <button className="btn btn-ghost !py-2" onClick={() => act(c.id, true)}>Done</button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
