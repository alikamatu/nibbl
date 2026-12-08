"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useGuest } from "@/components/guest/GuestFrame";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

export default function CartPage() {
  const { data, token, reload, guestToken } = useGuest();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  if (!data) return <p className="pt-6 text-slate">Opening the order…</p>;
  const lines = data.cart.lines;
  const sub = lines.reduce((n, l) => n + l.lineTotal, 0);
  async function qty(id: string, next: number) {
    if (next <= 0) await api(`/api/t/${token}/cart/lines/${id}`, { method: "DELETE" });
    else await api(`/api/t/${token}/cart/lines/${id}`, { method: "PATCH", body: JSON.stringify({ qty: next }) });
    await reload();
  }
  async function place() {
    setErr("");
    try {
      const order = await api<{ id: string }>(`/api/t/${token}/orders`, { method: "POST", token: guestToken, body: JSON.stringify({ couponCode: code }) });
      router.push(`/t/${token}/order/${order.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again, or tap to call a waiter.");
    }
  }
  return (
    <div>
      <h1 className="font-heading text-3xl font-extrabold">Your table&apos;s order</h1>
      <p className="text-slate">Everyone on {data.table.label} is adding to one order.</p>
      {lines.length === 0 && <p className="mt-6">Nothing here yet. Add something from the menu.</p>}
      <ul className="mt-4 space-y-4">
        {lines.map((l) => (
          <li key={l.id} className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{l.name}</p>
              {l.modifiers?.map((m) => <p key={m.name} className="text-sm text-slate">+ {m.name}</p>)}
              <div className="mt-2 flex items-center gap-2">
                <button className="btn btn-ghost !px-3 !py-1" onClick={() => qty(l.id, l.qty - 1)}>−</button>
                <span className="font-mono text-sm">{l.qty}</span>
                <button className="btn btn-ghost !px-3 !py-1" onClick={() => qty(l.id, l.qty + 1)}>+</button>
              </div>
            </div>
            <p className="money text-sm">{money(l.lineTotal, data.restaurant.currency)}</p>
          </li>
        ))}
      </ul>
      <label className="mt-6 block">
        <span className="label text-slate">Coupon code</span>
        <input className="mt-2 font-mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="AMA-7K4Q" />
      </label>
      {data.guest?.coupons?.[0] && (
        <button className="mt-2 text-sm text-scan" onClick={() => setCode(data.guest!.coupons[0].code)}>Use {data.guest.coupons[0].code}</button>
      )}
      <div className="mt-4 flex justify-between font-semibold"><span>Subtotal</span><span className="money">{money(sub, data.restaurant.currency)}</span></div>
      <p className="text-sm text-slate">Service and tax are added when you place the order.</p>
      {err && <p className="mt-3 text-alert">{err}</p>}
      <button className="btn btn-primary mt-4 w-full" disabled={!lines.length} onClick={place}>Place order</button>
    </div>
  );
}
