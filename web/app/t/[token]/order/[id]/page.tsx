"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useGuest } from "@/components/guest/GuestFrame";
import { api, loadGuest, saveGuest } from "@/lib/api";
import { money } from "@/lib/format";

type OrderView = {
  order: { id: string; status: string; paymentStatus: string; subtotal: number; discount: number; couponLabel?: string; serviceCharge: number; tax: number; total: number; lines: { id: string; name: string; qty: number; lineTotal: number; modifiers: { name: string }[] }[]; splits: { id: string; label: string; amount: number; status: string }[] };
  receipt?: { number: string; couponCode?: string; couponOffer?: string; total: number } | null;
};

export default function OrderPage() {
  const { token, id } = useParams<{ token: string; id: string }>();
  const { data } = useGuest();
  const [view, setView] = useState<OrderView | null>(null);
  const [err, setErr] = useState("");
  const [people, setPeople] = useState(2);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(true);
  const [code, setCode] = useState("");
  const [claimed, setClaimed] = useState("");
  const [stars, setStars] = useState(0);
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<{ message: string; googleReviewUrl?: string } | null>(null);

  async function load() {
    const v = await api<OrderView>(`/api/t/${token}/orders/${id}`);
    setView(v);
  }
  useEffect(() => { void load().catch((e) => setErr(e.message)); }, [id]);

  async function pay(method: string, splitId = "") {
    setErr("");
    try {
      const res = await api<{ authorizationUrl?: string; order: { paymentStatus: string } }>(`/api/t/${token}/orders/${id}/pay`, {
        method: "POST", body: JSON.stringify({ method, channel: "card", splitId }),
      });
      if (res.authorizationUrl) {
        const url = new URL(res.authorizationUrl);
        url.searchParams.set("token", token);
        url.searchParams.set("order", id);
        window.location.href = url.toString();
        return;
      }
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Your payment didn't go through. Try another way to pay, or pay later.");
    }
  }

  async function split() {
    await api(`/api/t/${token}/orders/${id}/split`, { method: "POST", body: JSON.stringify({ people }) });
    await load();
  }

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      if (!code) {
        const sent = await api<{ devCode?: string }>(`/api/t/${token}/otp`, { method: "POST", body: JSON.stringify({ phone, email }) });
        if (sent.devCode) setCode(sent.devCode);
        return;
      }
      const res = await api<{ token: string; guest?: { name: string } }>(`/api/t/${token}/otp/verify`, {
        method: "POST", body: JSON.stringify({ phone, email, code, name, consent, orderId: id }),
      });
      saveGuest(token, res.token, res.guest?.name || name);
      setClaimed("You're in. Your coupon is saved for your next visit.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That code doesn't match. Check it and try again, or ask for a new one.");
    }
  }

  async function rate() {
    const res = await api<{ message: string; googleReviewUrl?: string }>(`/api/t/${token}/feedback`, { method: "POST", body: JSON.stringify({ orderId: id, rating: stars, comment: note }) });
    setFeedback(res);
  }

  if (!view) return <p className="pt-6 text-slate">{err || "Opening your order…"}</p>;
  const o = view.order;
  const paid = o.paymentStatus === "paid";
  const later = o.paymentStatus === "pay_later";
  const known = !!loadGuest(token)?.token || !!data?.guest;
  return (
    <div>
      <h1 className="font-heading text-3xl font-extrabold">{paid ? `Thanks for dining at ${data?.restaurant.name || "the table"}.` : later ? "Pay at the counter when you're ready." : "Pay now, or pay later at the counter."}</h1>
      <ul className="mt-4 space-y-2">
        {o.lines.map((l) => (
          <li key={l.id} className="flex justify-between gap-3"><span>{l.qty} × {l.name}</span><span className="money text-sm">{money(l.lineTotal, data?.restaurant.currency)}</span></li>
        ))}
      </ul>
      <div className="mt-4 space-y-1 text-sm">
        <Row k="Subtotal" v={money(o.subtotal, data?.restaurant.currency)} />
        {o.discount > 0 && <Row k={o.couponLabel || "Coupon"} v={`−${money(o.discount, data?.restaurant.currency)}`} blue />}
        <Row k="Service charge" v={money(o.serviceCharge, data?.restaurant.currency)} />
        <Row k="Tax" v={money(o.tax, data?.restaurant.currency)} />
        <div className="flex justify-between border-t-2 border-midnight pt-2 text-xl font-extrabold"><span>Total</span><span className="money">{money(o.total, data?.restaurant.currency)}</span></div>
      </div>
      {err && <p className="mt-3 text-alert">{err}</p>}
      {!paid && !later && (
        <div className="mt-5 grid gap-2">
          <button className="btn btn-primary" onClick={() => pay("paystack")}>Pay now</button>
          <button className="btn btn-ghost" onClick={() => pay("pay_later")}>Pay later</button>
          <div className="mt-2 flex items-center gap-2">
            <input type="number" min={2} max={12} value={people} onChange={(e) => setPeople(Number(e.target.value))} className="w-20" />
            <button className="btn btn-ghost" onClick={split}>Split the bill</button>
          </div>
          {o.splits?.length > 0 && o.splits.map((s) => (
            <button key={s.id} className="btn btn-ghost" disabled={s.status === "paid"} onClick={() => pay("paystack", s.id)}>
              {s.label} · {money(s.amount, data?.restaurant.currency)}{s.status === "paid" ? " · paid" : ""}
            </button>
          ))}
        </div>
      )}
      {view.receipt && (
        <div className="mt-6">
          <Link className="btn btn-primary w-full" href={`/r/${view.receipt.number}`}>View receipt {view.receipt.number}</Link>
        </div>
      )}
      {paid && view.receipt?.couponCode && !known && !claimed && (
        <form onSubmit={claim} className="mt-8">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-lime font-heading text-lg font-extrabold text-midnight">−{data?.restaurant.welcomePercent || 15}%</div>
          <h2 className="mt-4 text-center font-heading text-3xl font-extrabold">A little something for next time.</h2>
          <p className="mt-2 text-center text-slate">Add your phone number or email to claim your coupon. No password needed.</p>
          <label className="mt-4 block"><span className="label text-slate">Phone or email</span>
            <input className="mt-1" value={phone || email} onChange={(e) => { setPhone(e.target.value); setEmail(""); }} />
          </label>
          <label className="mt-3 block"><span className="label text-slate">Name, optional</span>
            <input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {code && <label className="mt-3 block"><span className="label text-slate">Code</span>
            <input className="mt-1 font-mono" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>}
          <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 w-auto" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>Yes, {data?.restaurant.name} can send me offers and updates. Unsubscribe any time.</span>
          </label>
          <button className="btn btn-primary mt-4 w-full">{code ? "Claim my coupon" : "Send my code"}</button>
          <button type="button" className="mt-3 w-full text-sm text-slate" onClick={() => setClaimed("No thanks, maybe next time")}>No thanks, maybe next time</button>
        </form>
      )}
      {claimed && <p className="mt-4 rounded-lg bg-lime px-3 py-2 text-midnight">{claimed}</p>}
      {(paid || later) && !feedback && (
        <div className="mt-8">
          <h2 className="font-heading text-2xl font-extrabold">How was everything today?</h2>
          <div className="mt-3 flex gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={`h-11 w-11 rounded-full border ${stars === n ? "bg-scan text-white" : "border-mist"}`} onClick={() => setStars(n)}>{n}</button>
            ))}
          </div>
          <textarea className="mt-3" placeholder="A note, if you like" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn btn-dark mt-3" disabled={!stars} onClick={rate}>Send</button>
        </div>
      )}
      {feedback && (
        <div className="mt-6">
          <p>{feedback.message}</p>
          {feedback.googleReviewUrl && <a className="mt-2 inline-block text-scan" href={feedback.googleReviewUrl}>Share a Google review</a>}
        </div>
      )}
    </div>
  );
}

function Row({ k, v, blue }: { k: string; v: string; blue?: boolean }) {
  return <div className={`flex justify-between ${blue ? "font-semibold text-scan" : ""}`}><span>{k}</span><span className="font-mono">{v}</span></div>;
}
