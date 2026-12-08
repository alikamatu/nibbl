"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import { api } from "@/lib/api";

export default function CouponPage() {
  const { code } = useParams<{ code: string }>();
  const [data, setData] = useState<{ coupon: { code: string; offer: string; terms: string; status: string }; restaurant: string } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<typeof data>(`/api/c/${code}`).then(setData).catch((e) => setErr(e.message)); }, [code]);
  if (err) return <p className="p-8">{err}</p>;
  if (!data) return <p className="p-8 text-slate">Opening your coupon…</p>;
  return (
    <main className="flex min-h-screen items-center justify-center bg-paper p-6">
      <article className="grid w-full max-w-3xl overflow-hidden rounded-xl bg-scan text-white md:grid-cols-[1fr_220px]">
        <div className="p-8">
          <Logo variant="dark" className="h-8 w-auto" />
          <p className="mt-6">A little something for next time</p>
          <p className="font-heading text-6xl font-extrabold leading-none">{data.coupon.offer}</p>
          <p className="mt-2 text-lg">your next visit to {data.restaurant}</p>
          <p className="mt-8 text-sm text-white/90">{data.coupon.terms} · {data.coupon.status === "redeemed" ? "Used" : "One use"}</p>
        </div>
        <div className="flex flex-col items-center justify-center border-t border-dashed border-white/70 p-6 md:border-l md:border-t-0">
          <p className="font-mono text-xl font-bold tracking-widest">{data.coupon.code}</p>
        </div>
      </article>
    </main>
  );
}
