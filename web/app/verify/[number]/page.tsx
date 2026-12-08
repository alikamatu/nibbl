"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

export default function VerifyPage() {
  const { number } = useParams<{ number: string }>();
  const [data, setData] = useState<{ genuine: boolean; message: string; restaurant?: string; total?: number; currency?: string; table?: string } | null>(null);
  useEffect(() => { api<typeof data>(`/api/verify/${number}`).then(setData).catch(() => setData({ genuine: false, message: "We couldn't find that receipt." })); }, [number]);
  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <Logo />
      <h1 className="mt-8 font-heading text-3xl font-extrabold">{data?.message || "Checking the receipt…"}</h1>
      {data?.genuine && <p className="mt-3 text-slate">{data.restaurant} · {data.table} · <span className="money">{money(data.total, data.currency)}</span></p>}
    </main>
  );
}
