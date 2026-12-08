"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Logo } from "@/components/Logo";
import { api } from "@/lib/api";

function MockPay() {
  const q = useSearchParams();
  const reference = q.get("reference") || "";
  const token = q.get("token") || "";
  const order = q.get("order") || "";
  const [channel, setChannel] = useState("card");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    setErr("");
    try {
      const res = await api<{ order: { id: string } }>("/api/payments/mock/complete", { method: "POST", body: JSON.stringify({ reference, channel }) });
      const id = order || res.order.id;
      window.location.href = token ? `/t/${token}/order/${id}` : "/";
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Your payment didn't go through. Try another way to pay, or pay later.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-md bg-white px-6 py-8">
      <Logo />
      <h1 className="mt-8 font-heading text-3xl font-extrabold">Card or mobile money</h1>
      <p className="mt-2 text-slate">This is a sample payment. No charge is made.</p>
      <div className="mt-6 grid gap-2">
        <button className={`btn ${channel === "card" ? "btn-primary" : "btn-ghost"}`} onClick={() => setChannel("card")}>Card</button>
        <button className={`btn ${channel === "mobile_money" ? "btn-primary" : "btn-ghost"}`} onClick={() => setChannel("mobile_money")}>Mobile money</button>
      </div>
      {err && <p className="mt-4 text-alert">{err}</p>}
      <button className="btn btn-primary mt-6 w-full" disabled={busy || !reference} onClick={confirm}>Confirm payment</button>
    </main>
  );
}

export default function Page() {
  return <Suspense><MockPay /></Suspense>;
}
