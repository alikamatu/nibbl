"use client";

import { useEffect, useState } from "react";
import { staffApi, useCurrency } from "@/components/dash/Shell";
import { money } from "@/lib/format";

type Report = {
  orderCount: number; revenue: number; averageOrderValue: number;
  returnRate: number; returningGuests: number; guestsWithOrders: number;
  couponIssued: number; couponRedeemed: number; couponRedemptionRate: number;
  topItems: { name: string; qty: number; revenue: number }[];
  peakHours: { hour: number; orders: number }[];
};

export default function AnalyticsPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  const currency = useCurrency();
  useEffect(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);
    staffApi<Report>(`/api/analytics?from=${from.toISOString()}&to=${to.toISOString()}`).then(setReport).catch((e) => setErr(e.message));
  }, []);
  if (err) return <div><h1 className="font-heading text-4xl font-extrabold">Analytics</h1><p className="mt-4">{err}</p></div>;
  if (!report) return <p>Adding up the last 30 days…</p>;
  const shown = report.peakHours.filter((h) => h.hour >= 11 && h.hour <= 22);
  const max = Math.max(1, ...shown.map((h) => h.orders));
  const peak = Math.max(...shown.map((h) => h.orders));
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Analytics</h1>
      <p className="text-slate">The last 30 days. Return rate is guests who came back, divided by guests who ordered.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat k="Orders" v={String(report.orderCount)} />
        <Stat k="Average order" v={money(report.averageOrderValue, currency)} />
        <Stat k="Return rate" v={`${Math.round(report.returnRate * 100)}%`} hint={`${report.returningGuests} of ${report.guestsWithOrders} guests`} />
        <Stat k="Coupons used" v={`${Math.round(report.couponRedemptionRate * 100)}%`} hint={`${report.couponRedeemed} of ${report.couponIssued}`} />
      </div>
      <section className="card mt-6 p-5">
        <h2 className="font-heading text-2xl font-bold">Peak hours</h2>
        {shown.every((h) => h.orders === 0) ? <p className="mt-4 text-slate">No orders in this period yet.</p> : (
          <svg viewBox={`0 0 ${shown.length * 40} 190`} className="mt-4 h-56 w-full" role="img" aria-label="Peak hours">
            {shown.map((h, i) => {
              const bar = (h.orders / max) * 120;
              const isPeak = h.orders === peak && h.orders > 0;
              return (
                <g key={h.hour}>
                  <rect x={i * 40 + 10} y={150 - bar} width={18} height={bar} rx={4} fill={isPeak ? "#C8F34D" : "#2E5BFF"} />
                  <text x={i * 40 + 19} y={146 - bar} textAnchor="middle" fontSize="11" fill="#0B1F33" fontFamily="var(--font-mono), monospace">{h.orders}</text>
                  <text x={i * 40 + 19} y={176} textAnchor="middle" fontSize="11" fill="#5B6B7F" fontFamily="var(--font-mono), monospace">{String(h.hour).padStart(2, "0")}</text>
                </g>
              );
            })}
          </svg>
        )}
      </section>
      <section className="card mt-4 p-5">
        <h2 className="font-heading text-2xl font-bold">Top items</h2>
        <ul className="mt-3 space-y-2">
          {report.topItems.map((it) => (
            <li key={it.name} className="flex justify-between"><span>{it.name}</span><span className="money text-sm">{it.qty} · {money(it.revenue, currency)}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Stat({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return <article className="card p-4"><p className="label text-slate">{k}</p><p className="mt-1 font-heading text-3xl font-extrabold">{v}</p>{hint && <p className="text-sm text-slate">{hint}</p>}</article>;
}
