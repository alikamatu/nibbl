"use client";

import { useEffect, useMemo, useState } from "react";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { PageHeader, staffApi, useCurrency } from "@/components/dash/Shell";
import { Alert, Badge, Button, Skeleton } from "@/components/ui";
import { IconBranches, IconStar } from "@/components/ui/icons";
import { feedbackTagLabel } from "@/lib/feedback";
import { money } from "@/lib/format";

type TrendPoint = { key: string; label: string; revenue: number; orders: number };
type BreakdownStat = { key: string; label: string; orders: number; revenue: number };
type BranchMetric = {
  branchId: string;
  branchName: string;
  paidOrders: number;
  grossSales: number;
  tips: number;
  averageOrderValue: number;
};

type Report = {
  branchId?: string;
  canSeeAllBranches?: boolean;
  orderCount: number;
  revenue: number;
  prevOrderCount?: number;
  prevRevenue?: number;
  salesDeltaPct?: number;
  ordersDeltaPct?: number;
  tipTotal?: number;
  tippedOrders?: number;
  averageOrderValue: number;
  returnRate: number;
  returningGuests: number;
  guestsWithOrders: number;
  couponIssued: number;
  couponRedeemed: number;
  couponRedemptionRate: number;
  feedbackCount?: number;
  feedbackAverage?: number;
  feedbackPrivate?: number;
  ratingBreakdown?: { rating: number; count: number }[];
  feedbackTags?: { tag: string; positive: number; negative: number; total: number }[];
  topItems: { name: string; qty: number; revenue: number }[];
  peakHours: { hour: number; orders: number }[];
  series?: TrendPoint[];
  granularity?: "hour" | "day";
  byChannel?: BreakdownStat[];
  byPayment?: BreakdownStat[];
  byBranch?: BranchMetric[];
};

function deltaHint(pct?: number) {
  if (!pct || !Number.isFinite(pct)) return "";
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}% vs prev`;
}

export default function AnalyticsPage() {
  const filter = usePeriodBranch({ defaultPreset: "month" });
  const [report, setReport] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  const currency = useCurrency();

  useEffect(() => {
    setReport(null);
    setErr("");
    staffApi<Report>(`/api/analytics${filter.buildQuery()}`)
      .then(setReport)
      .catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter.fromIso, filter.toIso, filter.branchId]);

  const series = useMemo(() => report?.series ?? [], [report?.series]);
  const maxSeriesRev = useMemo(() => Math.max(1, ...series.map((p) => p.revenue)), [series]);
  const peakSeriesIdx = useMemo(() => {
    let best = -1;
    let bestVal = 0;
    series.forEach((p, i) => {
      if (p.revenue > bestVal) {
        bestVal = p.revenue;
        best = i;
      }
    });
    return best;
  }, [series]);

  const channelTotal = useMemo(
    () =>
      Math.max(
        1,
        (report?.byChannel ?? []).reduce((s, c) => s + c.orders, 0)
      ),
    [report?.byChannel]
  );
  const paymentTotal = useMemo(
    () =>
      Math.max(
        1,
        (report?.byPayment ?? []).reduce((s, p) => s + p.revenue, 0)
      ),
    [report?.byPayment]
  );

  const header = (
    <>
      <PageHeader
        title="Analytics"
        description={`${filter.periodLabel} · ${filter.activeBranchName}. Return rate is guests who came back, divided by guests who ordered.`}
        actions={
          filter.canSeeAllBranches && filter.branchId ? (
            <Button size="sm" variant="soft" onClick={() => filter.setBranchId("")}>
              Back to all branches
            </Button>
          ) : null
        }
      />
      <PeriodBranchBar state={filter} className="mb-5" />
    </>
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
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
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
        <Stat
          k="Paid sales"
          v={money(report.revenue, currency)}
          hint={deltaHint(report.salesDeltaPct) || `${report.orderCount} paid orders`}
        />
        <Stat
          k="Orders"
          v={String(report.orderCount)}
          hint={
            deltaHint(report.ordersDeltaPct) || `Avg ${money(report.averageOrderValue, currency)}`
          }
        />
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

      {/* Revenue Trend Chart */}
      {series.length > 0 ? (
        <section className="u-surface u-surface-pad mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="dash-section-title">
                {report.granularity === "hour" ? "Hourly revenue" : "Daily revenue"}
              </h2>
              <p className="text-[13px] text-slate">
                Paid sales over {filter.periodLabel.toLowerCase()} ({filter.activeBranchName})
              </p>
            </div>
            <Badge tone="blue">{money(report.revenue, currency)}</Badge>
          </div>
          <div className="mt-5 overflow-x-auto pb-1">
            <div
              className="flex h-44 items-end gap-1.5"
              style={{ minWidth: series.length > 16 ? `${series.length * 24}px` : "100%" }}
            >
              {series.map((pt, idx) => {
                const pct =
                  pt.revenue > 0 ? Math.max(8, Math.round((pt.revenue / maxSeriesRev) * 100)) : 3;
                const isPeak = idx === peakSeriesIdx && pt.revenue > 0;
                return (
                  <div
                    key={pt.key}
                    title={`${pt.label}: ${money(pt.revenue, currency)} (${pt.orders} orders)`}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                  >
                    <div className="flex h-full w-full items-end">
                      <div
                        className={`w-full rounded-t-lg transition-all ${
                          pt.revenue === 0
                            ? "bg-[rgba(11,31,51,0.06)]"
                            : isPeak
                              ? "bg-lime ring-1 ring-midnight/15"
                              : "bg-scan/85"
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <span className="truncate font-mono text-[10px] text-slate">
                      {series.length <= 14 || idx % 3 === 0 || idx === series.length - 1
                        ? pt.label
                        : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      ) : null}

      {/* Branch Performance Comparison (when viewing All branches) */}
      {report.byBranch && report.byBranch.length > 1 ? (
        <section className="u-surface mt-4 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(11,31,51,0.06)] px-6 py-4">
            <div>
              <h2 className="dash-section-title flex items-center gap-2">
                <IconBranches size={16} /> Branch comparison
              </h2>
              <p className="text-[13px] text-slate">Click any branch to filter Analytics to it</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="dash-table">
              <thead>
                <tr>
                  <th scope="col">Branch</th>
                  <th scope="col">Orders</th>
                  <th scope="col">Paid sales</th>
                  <th scope="col">Avg order</th>
                  <th scope="col">Tips</th>
                </tr>
              </thead>
              <tbody>
                {report.byBranch.map((b) => (
                  <tr
                    key={b.branchId}
                    onClick={() => filter.canSeeAllBranches && filter.setBranchId(b.branchId)}
                    className={
                      filter.canSeeAllBranches ? "cursor-pointer hover:bg-[#f6f8fb]" : undefined
                    }
                  >
                    <td className="font-semibold text-midnight">{b.branchName}</td>
                    <td className="font-mono">{b.paidOrders}</td>
                    <td className="money font-semibold">{money(b.grossSales, currency)}</td>
                    <td className="money text-slate">
                      {money(Math.round(b.averageOrderValue), currency)}
                    </td>
                    <td className="money text-emerald-700">{money(b.tips, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Channel & Payment Breakdown */}
      {report.byChannel?.length || report.byPayment?.length ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <section className="u-surface u-surface-pad">
            <h2 className="dash-section-title">Order channels</h2>
            <div className="mt-4 space-y-3">
              {(report.byChannel || []).map((c) => {
                const pct = Math.round((c.orders / channelTotal) * 100);
                return (
                  <div key={c.key}>
                    <div className="flex items-center justify-between text-[13.5px]">
                      <span className="font-medium text-midnight">{c.label}</span>
                      <span className="font-mono text-xs text-slate">
                        {c.orders} ({pct}%) · {money(c.revenue, currency)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[rgba(11,31,51,0.08)]">
                      <div
                        className="h-full rounded-full bg-scan"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
          <section className="u-surface u-surface-pad">
            <h2 className="dash-section-title">Payment mix</h2>
            <div className="mt-4 space-y-3">
              {(report.byPayment || []).map((p) => {
                const pct = Math.round((p.revenue / paymentTotal) * 100);
                return (
                  <div key={p.key}>
                    <div className="flex items-center justify-between text-[13.5px]">
                      <span className="font-medium text-midnight">{p.label}</span>
                      <span className="font-mono text-xs text-slate">
                        {money(p.revenue, currency)} ({pct}%)
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[rgba(11,31,51,0.08)]">
                      <div
                        className="h-full rounded-full bg-midnight"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}

      <section className="u-surface u-surface-pad mt-4">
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="dash-section-title">Guest feedback</h2>
            <p className="text-[13px] text-slate">
              {report.feedbackCount
                ? `${report.feedbackCount} ratings in this period · ${report.feedbackPrivate || 0} flagged for follow-up`
                : "No guest ratings recorded in this period yet."}
            </p>
          </div>
          {report.feedbackCount ? (
            <div className="flex items-center gap-1.5 rounded-full bg-midnight px-3.5 py-1.5 font-heading text-[15px] font-bold text-white">
              <IconStar size={15} className="text-[#f2a93b]" />
              <span>{(report.feedbackAverage || 0).toFixed(1)}</span>
              <span className="text-[12px] font-normal text-white/70">/ 5</span>
            </div>
          ) : null}
        </div>

        {report.feedbackCount ? (
          <div className="mt-5 grid gap-6 lg:grid-cols-2">
            <div className="grid gap-2.5">
              {(report.ratingBreakdown || []).map((b) => {
                const pct = report.feedbackCount
                  ? Math.round((b.count / report.feedbackCount) * 100)
                  : 0;
                return (
                  <div key={b.rating} className="flex items-center gap-3 text-[13px]">
                    <span className="w-8 shrink-0 font-mono font-semibold text-midnight">
                      {b.rating} ★
                    </span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[rgba(11,31,51,0.08)]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pct}%`,
                          background:
                            b.rating >= 4 ? "#2e5bff" : b.rating === 3 ? "#f59e0b" : "#dc2626",
                        }}
                      />
                    </div>
                    <span className="w-16 shrink-0 text-right font-mono text-slate">
                      {b.count} ({pct}%)
                    </span>
                  </div>
                );
              })}
            </div>

            <div>
              <p className="label text-slate">Top guest topics</p>
              {report.feedbackTags && report.feedbackTags.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {report.feedbackTags.map((t) => (
                    <div
                      key={t.tag}
                      className="flex items-center gap-2 rounded-2xl bg-[#f6f8fb] px-3.5 py-2 text-[13px]"
                    >
                      <span className="font-semibold text-midnight">{feedbackTagLabel(t.tag)}</span>
                      {t.positive > 0 ? <Badge tone="green">+{t.positive}</Badge> : null}
                      {t.negative > 0 ? <Badge tone="red">−{t.negative}</Badge> : null}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-[13.5px] text-slate">
                  Topic tags appear here as guests tap chips like Food, Service, or Wait time.
                </p>
              )}
            </div>
          </div>
        ) : null}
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
