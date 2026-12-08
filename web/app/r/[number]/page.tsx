"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import { api } from "@/lib/api";
import { API, money, when } from "@/lib/format";

type Receipt = {
  number: string; restaurantName: string; address: string; tableLabel: string; createdAt: string;
  guestName: string; lines: { id: string; name: string; qty: number; unitPrice: number; lineTotal: number; modifiers: { name: string; price: number }[] }[];
  subtotal: number; discount: number; couponLabel?: string; serviceCharge: number; serviceBps: number; tax: number; taxLabel: string; total: number;
  paymentMethod: string; currency?: string; couponCode?: string; couponOffer?: string; couponTerms?: string;
};

export default function ReceiptPage() {
  const { number } = useParams<{ number: string }>();
  const [rec, setRec] = useState<Receipt | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<Receipt>(`/api/r/${number}`).then(setRec).catch((e) => setErr(e.message)); }, [number]);
  if (err) return <p className="p-8">{err}</p>;
  if (!rec) return <p className="p-8 text-slate">Opening your receipt…</p>;
  const pay = rec.paymentMethod === "counter" ? "Paid at the counter" : rec.paymentMethod === "mobile_money" ? "Paid with mobile money" : "Paid at table";
  const ccy = rec.currency || "GHS";
  return (
    <main className="min-h-screen bg-mist px-4 py-8">
      <article className="mx-auto max-w-md bg-white px-6 py-8 shadow-sm">
        <div className="flex justify-center"><Logo className="h-7 w-auto" /></div>
        <h1 className="mt-4 text-center font-heading text-3xl font-extrabold">{rec.restaurantName}</h1>
        <p className="text-center text-sm text-slate">{rec.address}</p>
        <hr className="my-4 border-dashed border-mist" />
        <div className="flex justify-between font-mono text-xs text-slate"><span>Receipt {rec.number}</span><span>{rec.tableLabel}</span></div>
        <div className="flex justify-between font-mono text-xs text-slate"><span>{when(rec.createdAt)}</span></div>
        <hr className="my-4 border-dashed border-mist" />
        {rec.lines.map((l) => (
          <div key={l.id} className="mt-2">
            <div className="flex justify-between text-sm"><span className="font-mono">{l.qty} × {l.name}</span><span className="money">{money(l.unitPrice * l.qty, ccy)}</span></div>
            {l.modifiers?.map((m) => (
              <div key={m.name} className="flex justify-between pl-4 text-xs text-slate"><span className="font-mono">+ {m.name}</span><span className="money">{money(m.price * l.qty, ccy)}</span></div>
            ))}
          </div>
        ))}
        <hr className="my-4 border-dashed border-mist" />
        <Line k="Subtotal" v={money(rec.subtotal, ccy)} />
        {rec.discount > 0 && <Line k={rec.couponLabel || "Coupon"} v={`−${money(rec.discount, ccy)}`} blue />}
        <Line k={`Service charge ${Math.round((rec.serviceBps || 0) / 100)}%`} v={money(rec.serviceCharge, ccy)} />
        <Line k={rec.taxLabel || "Tax"} v={money(rec.tax, ccy)} />
        <div className="mt-3 flex justify-between border-t-2 border-midnight pt-2 font-heading text-2xl font-extrabold"><span>Total</span><span className="money">{money(rec.total, ccy)}</span></div>
        <p className="text-sm text-slate">{pay}</p>
        {rec.couponCode && (
          <div className="mt-6 flex items-center gap-3 rounded-xl bg-lime p-4 text-midnight">
            <img alt="" className="h-16 w-16 rounded-md bg-white" src={`${API}/api/tables/qr-placeholder`} style={{ display: "none" }} />
            <div>
              <p className="font-heading text-xl font-extrabold">Thanks{rec.guestName ? `, ${rec.guestName}` : ""}.</p>
              <p className="text-sm">Your next-visit coupon is below. Show it on your next visit.</p>
              <p className="mt-1 font-mono text-sm font-bold">{rec.couponCode}</p>
              <p className="text-xs">{rec.couponOffer} · {rec.couponTerms}</p>
            </div>
          </div>
        )}
        <a className="btn btn-primary mt-6 w-full" href={`${API}/api/r/${rec.number}/pdf`}>Download PDF</a>
      </article>
      {rec.couponCode && (
        <a href={`/c/${rec.couponCode}`} className="mx-auto mt-4 block max-w-md rounded-xl bg-scan p-6 text-white">
          <p className="text-sm">A little something for next time</p>
          <p className="font-heading text-5xl font-extrabold">{rec.couponOffer}</p>
          <p>your next visit to {rec.restaurantName}</p>
          <p className="mt-4 font-mono">{rec.couponCode}</p>
          <p className="mt-2 text-sm text-white/90">{rec.couponTerms}</p>
        </a>
      )}
    </main>
  );
}

function Line({ k, v, blue }: { k: string; v: string; blue?: boolean }) {
  return <div className={`mt-1 flex justify-between text-sm ${blue ? "font-bold text-scan" : ""}`}><span className="font-mono">{k}</span><span className="money">{v}</span></div>;
}
