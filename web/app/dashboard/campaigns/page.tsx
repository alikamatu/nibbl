"use client";

import { useEffect, useState } from "react";
import { staffApi } from "@/components/dash/Shell";

export default function CampaignsPage() {
  const [rows, setRows] = useState<{ id: string; name: string; channel: string; sent: number; body: string }[]>([]);
  const [messages, setMessages] = useState<{ id: string; to: string; channel: string; body: string; status: string; kind: string }[]>([]);
  const [form, setForm] = useState({ name: "A note for regulars", channel: "sms", audience: "regular", body: "Hi {{name}}, your coupon from {{restaurant}} is still waiting. Come back and enjoy it." });
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  async function load() {
    setRows(await staffApi("/api/campaigns"));
    setMessages(await staffApi("/api/messages"));
  }
  useEffect(() => { load().catch((e) => setErr(e.message)); }, []);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setOk("");
    try {
      const camp = await staffApi<{ sent: number }>("/api/campaigns", { method: "POST", body: JSON.stringify(form) });
      setOk(`Sent to ${camp.sent}.`);
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : ""); }
  }
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Campaigns</h1>
      <p className="text-slate">SMS, WhatsApp or email. One message, one ask, and an easy opt-out.</p>
      <form onSubmit={send} className="card mt-4 grid gap-3 p-4">
        <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <div className="grid gap-3 md:grid-cols-2">
          <select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
            <option value="sms">SMS</option><option value="whatsapp">WhatsApp</option><option value="email">Email</option>
          </select>
          <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
            <option value="all">Everyone who agreed</option>
            <option value="new">New</option>
            <option value="regular">Regulars</option>
            <option value="lapsed">Lapsed</option>
          </select>
        </div>
        <textarea rows={4} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        {err && <p className="text-alert">{err}</p>}
        {ok && <p className="rounded bg-lime px-3 py-2 text-midnight">{ok}</p>}
        <button className="btn btn-primary">Send</button>
      </form>
      <h2 className="mt-8 font-heading text-2xl font-bold">Log</h2>
      <ul className="mt-3 space-y-2">{messages.map((m) => <li key={m.id} className="card p-3 text-sm"><span className="label text-slate">{m.channel} · {m.kind} · {m.status}</span><p className="mt-1">{m.to}</p><p className="text-slate">{m.body}</p></li>)}</ul>
    </div>
  );
}
