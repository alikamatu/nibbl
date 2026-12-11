"use client";

import { useEffect, useState } from "react";
import { PageHeader, staffApi, useCurrency } from "@/components/dash/Shell";
import { Alert, DateRangePicker, Skeleton, formatCompactRange } from "@/components/ui";
import { money } from "@/lib/format";

type Report = {
  orderCount: number;
  revenue: number;
  tipTotal?: number;
  tippedOrders?: number;
  averageOrderValue: number;
  returnRate: number;
  returningGuests: number;
  guestsWithOrders: number;
  couponIssued: number;
  couponRedeemed: number;
  couponRedemptionRate: number;
  topItems: { name: string; qty: number; revenue: number }[];
  peakHours: { hour: number; orders: number }[];
};

function initialRange() {
  const to = new Date();
  to.setHours(0, 0, 0, 0);
  const from = new Date(to);
  from.setDate(from.getDate() - 29);
  return { from, to };
}

export default function AnalyticsPage() {
  const [range, setRange] = useState(initialRange);
  const [report, setReport] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  const currency = useCurrency();

  useEffect(() => {
    setReport(null);
    setErr("");
    const fromIso = new Date(
      range.from.getFullYear(),
      range.from.getMonth(),
      range.from.getDate(),
      0,
      0,
      0
    ).toISOString();
    const toIso = new Date(
      range.to.getFullYear(),
      range.to.getMonth(),
      range.to.getDate(),
      23,
      59,
      59,
      999
    ).toISOString();
    staffApi<Report>(`/api/analytics?from=${fromIso}&to=${toIso}`)
      .then(setReport)
      .catch((e) => setErr(e.message));
  }, [range]);

  const header = (
    <PageHeader
      title="Analytics"
      description={`${formatCompactRange(range.from, range.to)}. Return rate is guests who came back, divided by guests who ordered.`}
      actions={<DateRangePicker value={range} onChange={setRange} maxDate={new Date()} />}
    />
  );
  if (err)
    return (
      <>
        {header}
        <Alert tone="error">{err}</Alert>
      </>
    );
  if (!report)
    return (
      <>
        {header}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[104px] rounded-[24px]" />
          ))}
        </div>
        <Skeleton className="mt-6 h-72 rounded-[24px]" />
      </>
    );
  const shown = report.peakHours.filter((h) => h.hour >= 11 && h.hour <= 22);
  const max = Math.max(1, ...shown.map((h) => h.orders));
  const peak = Math.max(...shown.map((h) => h.orders));
  return (
    <>
      {header}
      <div className="u-stagger grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat k="Orders" v={String(report.orderCount)} hint={money(report.revenue, currency)} />
        <Stat k="Average order" v={money(report.averageOrderValue, currency)} />
        <Stat
          k="Tips"
          v={money(report.tipTotal || 0, currency)}
          hint={`${report.tippedOrders || 0} tipped · 0% fee`}
        />
        <Stat
          k="Return rate"
          v={`${Math.round(report.returnRate * 100)}%`}
          hint={`${report.returningGuests} of ${report.guestsWithOrders} guests`}
        />
        <Stat
          k="Coupons used"
          v={`${Math.round(report.couponRedemptionRate * 100)}%`}
          hint={`${report.couponRedeemed} of ${report.couponIssued}`}
        />
      </div>
      <section className="u-surface u-surface-pad mt-6">
        <h2 className="dash-section-title">Peak hours</h2>
        {shown.every((h) => h.orders === 0) ? (
          <p className="mt-4 text-slate">No orders in this period yet.</p>
        ) : (
          <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
            <svg
              viewBox={`0 0 ${shown.length * 40} 190`}
              className="mt-4 h-56 w-full min-w-[480px]"
              role="img"
              aria-label="Peak hours"
            >
              {shown.map((h, i) => {
                const bar = (h.orders / max) * 120;
                const isPeak = h.orders === peak && h.orders > 0;
                return (
                  <g key={h.hour}>
                    <rect
                      x={i * 40 + 10}
                      y={150 - bar}
                      width={18}
                      height={bar}
                      rx={4}
                      fill={isPeak ? "#C8F34D" : "#2E5BFF"}
                    />
                    <text
                      x={i * 40 + 19}
                      y={146 - bar}
                      textAnchor="middle"
                      fontSize="11"
                      fill="#0B1F33"
                      fontFamily="var(--font-mono), monospace"
                    >
                      {h.orders}
                    </text>
                    <text
                      x={i * 40 + 19}
                      y={176}
                      textAnchor="middle"
                      fontSize="11"
                      fill="#5B6B7F"
                      fontFamily="var(--font-mono), monospace"
                    >
                      {String(h.hour).padStart(2, "0")}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>
      <section className="u-surface u-surface-pad mt-4">
        <h2 className="dash-section-title">Top items</h2>
        <ul className="dash-list mt-3">
          {report.topItems.map((it) => (
            <li key={it.name} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0 truncate">{it.name}</span>
              <span className="money shrink-0 text-sm text-slate">
                {it.qty} · {money(it.revenue, currency)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Stat({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <article className="dash-stat">
      <p className="label text-slate">{k}</p>
      <p className="dash-stat-value">{v}</p>
      {hint && <p className="truncate text-[13px] text-slate">{hint}</p>}
    </article>
  );
}
