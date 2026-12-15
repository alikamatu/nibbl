"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { PageHeader, staffApi, useStaff } from "@/components/dash/Shell";
import { Alert, Badge, Button, EmptyState, Skeleton } from "@/components/ui";
import {
  IconBranches,
  IconCalls,
  IconChart,
  IconChat,
  IconChevronRight,
  IconKitchen,
  IconOrders,
  IconTables,
} from "@/components/ui/icons";
import { money } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type TrendPoint = {
  key: string;
  label: string;
  revenue: number;
  orders: number;
};

type BreakdownStat = {
  key: string;
  label: string;
  orders: number;
  revenue: number;
};

type BranchMetric = {
  branchId: string;
  branchName: string;
  paidOrders: number;
  grossSales: number;
  tips: number;
  averageOrderValue: number;
  unpaidBalance: number;
  occupiedTables: number;
  totalTables: number;
  openCalls: number;
  feedbackAverage: number;
  openLowFeedback: number;
};

type OverviewSales = {
  grossSales: number;
  netSales: number;
  discounts: number;
  serviceCharge: number;
  tax: number;
  tips: number;
  paidOrders: number;
  unpaidOrders: number;
  unpaidBalance: number;
  cancelledOrders: number;
  averageOrderValue: number;
  prevGrossSales: number;
  prevPaidOrders: number;
  salesDeltaPct: number;
  ordersDeltaPct: number;
};

type OverviewPulse = {
  activeOrders: number;
  preparingOrders: number;
  readyOrders: number;
  lateOrders: number;
  occupiedTables: number;
  totalTables: number;
  openCalls: number;
  openLowFeedback: number;
  walkInActive: number;
};

type TopItem = {
  name: string;
  qty: number;
  revenue: number;
};

type OverviewResponse = {
  scope: "overall" | "branch";
  branchId?: string;
  branchName?: string;
  canSeeAllBranches: boolean;
  currency: string;
  from: string;
  to: string;
  sales: OverviewSales;
  series: TrendPoint[];
  granularity: "hour" | "day";
  byBranch: BranchMetric[];
  byChannel: BreakdownStat[];
  byPayment: BreakdownStat[];
  topItems: TopItem[];
  pulse: OverviewPulse;
};

function DeltaPill({ pct, dark = false }: { pct: number; dark?: boolean }) {
  if (!Number.isFinite(pct) || pct === 0) {
    return (
      <span
        className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
          dark ? "bg-white/10 text-white/65" : "bg-[rgba(11,31,51,0.06)] text-slate"
        }`}
      >
        0% vs prev
      </span>
    );
  }
  const positive = pct > 0;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
        positive
          ? dark
            ? "bg-lime/20 text-lime"
            : "bg-emerald-50 text-emerald-700"
          : dark
            ? "bg-rose-400/20 text-rose-200"
            : "bg-rose-50 text-rose-700"
      }`}
    >
      {positive ? "+" : ""}
      {pct.toFixed(1)}% vs prev
    </span>
  );
}

export default function OverviewPage() {
  const profile = useStaff();
  const access = useAccess();
  const filter = usePeriodBranch({ defaultPreset: "today" });
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await staffApi<OverviewResponse>(`/api/overview${filter.buildQuery()}`);
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load overview.");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter.fromIso, filter.toIso, filter.branchId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const currency = data?.currency || profile?.restaurant.currency || "GHS";
  const maxSeriesRev = useMemo(
    () => Math.max(1, ...(data?.series ?? []).map((p) => p.revenue)),
    [data?.series]
  );
  const peakIdx = useMemo(() => {
    if (!data?.series?.length) return -1;
    let best = -1;
    let bestVal = 0;
    data.series.forEach((p, idx) => {
      if (p.revenue > bestVal) {
        bestVal = p.revenue;
        best = idx;
      }
    });
    return best;
  }, [data?.series]);

  const channelTotal = useMemo(
    () =>
      Math.max(
        1,
        (data?.byChannel ?? []).reduce((acc, c) => acc + c.orders, 0)
      ),
    [data?.byChannel]
  );
  const paymentTotal = useMemo(
    () =>
      Math.max(
        1,
        (data?.byPayment ?? []).reduce((acc, p) => acc + p.revenue, 0)
      ),
    [data?.byPayment]
  );

  const activePoint =
    hoveredIdx !== null && data?.series?.[hoveredIdx] ? data.series[hoveredIdx] : null;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <Badge tone="blue" className="normal-case tracking-normal">
            {data?.scope === "branch" ? "Branch overview" : "Business overview"}
          </Badge>
        }
        title={
          data?.scope === "branch"
            ? data.branchName || filter.activeBranchName
            : profile?.restaurant.name || "Overall performance"
        }
        description={
          data?.scope === "branch"
            ? `Sales, orders, and live floor health for ${data.branchName || filter.activeBranchName} · ${filter.periodLabel}.`
            : `Overall sales, orders, and live operations across ${filter.branches.length > 1 ? `${filter.branches.length} branches` : "your restaurant"} · ${filter.periodLabel}.`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {filter.canSeeAllBranches && filter.branchId ? (
              <Button variant="soft" size="sm" onClick={() => filter.setBranchId("")}>
                Back to all branches
              </Button>
            ) : null}
            <Button variant="white" size="sm" onClick={() => void load()} loading={loading}>
              Refresh
            </Button>
          </div>
        }
      />

      <PeriodBranchBar state={filter} />

      {error ? <Alert tone="error">{error}</Alert> : null}

      {loading && !data ? (
        <div className="space-y-4">
          <Skeleton className="h-52 w-full rounded-[26px]" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
          </div>
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : data ? (
        <>
          {/* Nibbl Midnight Executive Telemetry Hero */}
          <section
            className="relative overflow-hidden rounded-[26px] bg-midnight p-6 text-white shadow-[0_24px_60px_-28px_rgba(11,31,51,0.45)] sm:p-7"
            style={{
              backgroundImage:
                "radial-gradient(640px 260px at 96% 0%, rgba(46,91,255,0.42), transparent 65%), radial-gradient(420px 220px at 0% 100%, rgba(200,243,77,0.14), transparent 70%)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-lime">
                  <span className="h-1.5 w-1.5 rounded-full bg-lime" />
                  {data.scope === "overall"
                    ? `Overall · ${Math.max(1, data.byBranch.length)} ${data.byBranch.length === 1 ? "branch" : "branches"}`
                    : data.branchName || filter.activeBranchName}
                </span>
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/80">
                  {filter.periodLabel}
                </span>
                {access.roleName ? (
                  <span className="rounded-full border border-white/15 px-2.5 py-0.5 text-[11px] font-medium text-white/70">
                    {access.roleName} view
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-white/65">
                <span>
                  Net sales:{" "}
                  <strong className="font-mono text-white">
                    {money(data.sales.netSales, currency)}
                  </strong>
                </span>
                {data.sales.discounts > 0 ? (
                  <span>
                    Discounts:{" "}
                    <strong className="font-mono text-white">
                      -{money(data.sales.discounts, currency)}
                    </strong>
                  </span>
                ) : null}
              </div>
            </div>

            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/60">
                  Gross sales
                </p>
                <p className="money mt-2 font-heading text-3xl font-bold tracking-tight text-white">
                  {money(data.sales.grossSales, currency)}
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <DeltaPill pct={data.sales.salesDeltaPct} dark />
                </div>
              </div>

              <div className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/60">
                  Paid orders
                </p>
                <p className="mt-2 font-heading text-3xl font-bold tracking-tight text-white">
                  {data.sales.paidOrders}
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <DeltaPill pct={data.sales.ordersDeltaPct} dark />
                </div>
              </div>

              <div className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/60">
                  Average check
                </p>
                <p className="money mt-2 font-heading text-3xl font-bold tracking-tight text-white">
                  {money(Math.round(data.sales.averageOrderValue), currency)}
                </p>
                <p className="mt-2.5 text-xs text-white/60">
                  {data.sales.unpaidOrders > 0
                    ? `${data.sales.unpaidOrders} unpaid · ${money(data.sales.unpaidBalance, currency)}`
                    : "All period orders settled"}
                </p>
              </div>

              <div className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/60">
                  Guest tips
                </p>
                <p className="money mt-2 font-heading text-3xl font-bold tracking-tight text-lime">
                  {money(data.sales.tips, currency)}
                </p>
                <p className="mt-2.5 text-xs text-white/60">100% goes to your team · 0% fee</p>
              </div>
            </div>
          </section>

          {/* Live Operations Pulse Strip */}
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Link
              href="/dashboard"
              className="u-surface group flex items-center justify-between rounded-2xl p-4 transition hover:ring-1 hover:ring-scan/30"
            >
              <div>
                <p className="flex items-center gap-1.5 text-xs font-medium text-slate">
                  <IconOrders size={14} /> Active orders
                </p>
                <p className="mt-1.5 font-heading text-2xl font-bold text-midnight">
                  {data.pulse.activeOrders}
                </p>
                <p className="mt-0.5 text-[11px] text-slate">
                  {data.pulse.preparingOrders} cooking · {data.pulse.readyOrders} ready
                </p>
              </div>
              <IconChevronRight
                size={16}
                className="text-slate transition group-hover:translate-x-0.5 group-hover:text-scan"
              />
            </Link>

            <Link
              href="/kitchen"
              className="u-surface group flex items-center justify-between rounded-2xl p-4 transition hover:ring-1 hover:ring-scan/30"
            >
              <div>
                <p className="flex items-center gap-1.5 text-xs font-medium text-slate">
                  <IconKitchen size={14} /> Late tickets
                </p>
                <p
                  className={`mt-1.5 font-heading text-2xl font-bold ${
                    data.pulse.lateOrders > 0 ? "text-alert" : "text-midnight"
                  }`}
                >
                  {data.pulse.lateOrders}
                </p>
                <p className="mt-0.5 text-[11px] text-slate">
                  {data.pulse.lateOrders > 0 ? "Needs kitchen attention" : "Kitchen on pace"}
                </p>
              </div>
              <IconChevronRight
                size={16}
                className="text-slate transition group-hover:translate-x-0.5 group-hover:text-scan"
              />
            </Link>

            <Link
              href="/dashboard/floor"
              className="u-surface group flex items-center justify-between rounded-2xl p-4 transition hover:ring-1 hover:ring-scan/30"
            >
              <div>
                <p className="flex items-center gap-1.5 text-xs font-medium text-slate">
                  <IconTables size={14} /> Seated tables
                </p>
                <p className="mt-1.5 font-heading text-2xl font-bold text-midnight">
                  {data.pulse.occupiedTables}
                  <span className="text-base font-normal text-slate">
                    /{data.pulse.totalTables}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-slate">
                  {data.pulse.walkInActive > 0
                    ? `+ ${data.pulse.walkInActive} walk-in/phone`
                    : "Floor occupancy live"}
                </p>
              </div>
              <IconChevronRight
                size={16}
                className="text-slate transition group-hover:translate-x-0.5 group-hover:text-scan"
              />
            </Link>

            <Link
              href="/dashboard/calls"
              className="u-surface group flex items-center justify-between rounded-2xl p-4 transition hover:ring-1 hover:ring-scan/30"
            >
              <div>
                <p className="flex items-center gap-1.5 text-xs font-medium text-slate">
                  <IconCalls size={14} /> Waiter calls
                </p>
                <p
                  className={`mt-1.5 font-heading text-2xl font-bold ${
                    data.pulse.openCalls > 0 ? "text-amber-600" : "text-midnight"
                  }`}
                >
                  {data.pulse.openCalls}
                </p>
                <p className="mt-0.5 text-[11px] text-slate">
                  {data.pulse.openCalls > 0 ? "Open requests waiting" : "No open calls"}
                </p>
              </div>
              <IconChevronRight
                size={16}
                className="text-slate transition group-hover:translate-x-0.5 group-hover:text-scan"
              />
            </Link>

            <Link
              href="/dashboard/feedback"
              className="u-surface group flex items-center justify-between rounded-2xl p-4 transition hover:ring-1 hover:ring-scan/30"
            >
              <div>
                <p className="flex items-center gap-1.5 text-xs font-medium text-slate">
                  <IconChat size={14} /> Needs a look
                </p>
                <p
                  className={`mt-1.5 font-heading text-2xl font-bold ${
                    data.pulse.openLowFeedback > 0 ? "text-alert" : "text-midnight"
                  }`}
                >
                  {data.pulse.openLowFeedback}
                </p>
                <p className="mt-0.5 text-[11px] text-slate">Open 1–3★ guest notes</p>
              </div>
              <IconChevronRight
                size={16}
                className="text-slate transition group-hover:translate-x-0.5 group-hover:text-scan"
              />
            </Link>
          </section>

          {/* Revenue Trend Chart */}
          <section className="u-surface u-surface-pad">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="label text-slate">
                  {data.granularity === "hour" ? "Hourly sales pulse" : "Daily sales trend"}
                </p>
                <h2 className="mt-0.5 font-heading text-lg font-bold text-midnight">
                  Paid revenue over {filter.periodLabel.toLowerCase()}
                </h2>
              </div>
              <div className="rounded-xl bg-paper px-3.5 py-2 text-right">
                {activePoint ? (
                  <>
                    <p className="font-mono text-[11px] text-slate">{activePoint.label}</p>
                    <p className="font-heading text-sm font-bold text-midnight">
                      {money(activePoint.revenue, currency)} · {activePoint.orders}{" "}
                      {activePoint.orders === 1 ? "order" : "orders"}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-mono text-[11px] text-slate">Period total</p>
                    <p className="font-heading text-sm font-bold text-midnight">
                      {money(data.sales.grossSales, currency)} · {data.sales.paidOrders} paid
                    </p>
                  </>
                )}
              </div>
            </div>

            {data.series.length === 0 ? (
              <p className="mt-6 text-sm text-slate">No sales recorded in this period yet.</p>
            ) : (
              <div className="mt-6 overflow-x-auto pb-1">
                <div
                  className="flex h-48 items-end gap-1.5"
                  style={{
                    minWidth: data.series.length > 16 ? `${data.series.length * 24}px` : "100%",
                  }}
                >
                  {data.series.map((pt, idx) => {
                    const pct =
                      pt.revenue > 0
                        ? Math.max(8, Math.round((pt.revenue / maxSeriesRev) * 100))
                        : 3;
                    const isPeak = idx === peakIdx && pt.revenue > 0;
                    const isHover = hoveredIdx === idx;
                    return (
                      <button
                        key={pt.key}
                        type="button"
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                        onFocus={() => setHoveredIdx(idx)}
                        onBlur={() => setHoveredIdx(null)}
                        title={`${pt.label}: ${money(pt.revenue, currency)} (${pt.orders} orders)`}
                        className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5 focus:outline-none"
                      >
                        <div className="flex h-full w-full items-end">
                          <div
                            className={`w-full rounded-t-lg transition-all duration-200 ${
                              pt.revenue === 0
                                ? "bg-[rgba(11,31,51,0.06)]"
                                : isPeak
                                  ? "bg-lime ring-1 ring-midnight/15"
                                  : isHover
                                    ? "bg-midnight"
                                    : "bg-scan/85 group-hover:bg-scan"
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="truncate font-mono text-[10px] text-slate">
                          {data.series.length <= 14 ||
                          idx % 3 === 0 ||
                          idx === data.series.length - 1
                            ? pt.label
                            : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Branch Performance Comparison Table (Owner / Multi-Branch) */}
          {data.byBranch.length > 0 ? (
            <section className="u-surface overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(11,31,51,0.06)] px-6 py-4">
                <div>
                  <p className="label flex items-center gap-1.5 text-slate">
                    <IconBranches size={13} /> Branch breakdown
                  </p>
                  <h2 className="mt-0.5 font-heading text-lg font-bold text-midnight">
                    {data.scope === "overall"
                      ? "Performance by branch"
                      : `${data.branchName || filter.activeBranchName} snapshot`}
                  </h2>
                </div>
                {data.scope === "overall" && data.byBranch.length > 1 ? (
                  <p className="text-xs text-slate">Click any branch row to drill in</p>
                ) : null}
              </div>
              <div className="overflow-x-auto">
                <table className="dash-table min-w-[720px]">
                  <thead>
                    <tr>
                      <th scope="col">Branch</th>
                      <th scope="col" className="text-right">
                        Paid orders
                      </th>
                      <th scope="col" className="text-right">
                        Gross sales
                      </th>
                      <th scope="col" className="text-right">
                        Avg check
                      </th>
                      <th scope="col" className="text-right">
                        Tips
                      </th>
                      <th scope="col" className="text-right">
                        Unpaid
                      </th>
                      <th scope="col" className="text-right">
                        Floor
                      </th>
                      <th scope="col" className="text-right">
                        Calls
                      </th>
                      <th scope="col" className="text-right">
                        Rating
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byBranch.map((b) => {
                      const clickable = filter.canSeeAllBranches && data.byBranch.length > 1;
                      return (
                        <tr
                          key={b.branchId}
                          onClick={() => clickable && filter.setBranchId(b.branchId)}
                          className={
                            clickable ? "cursor-pointer transition hover:bg-paper" : undefined
                          }
                        >
                          <td className="font-semibold text-midnight">
                            <div className="flex items-center gap-2">
                              <span>{b.branchName}</span>
                              {b.openLowFeedback > 0 ? (
                                <Badge tone="amber">{b.openLowFeedback} low ★</Badge>
                              ) : null}
                            </div>
                          </td>
                          <td className="text-right font-mono text-midnight">{b.paidOrders}</td>
                          <td className="money text-right font-semibold text-midnight">
                            {money(b.grossSales, currency)}
                          </td>
                          <td className="money text-right text-slate">
                            {money(Math.round(b.averageOrderValue), currency)}
                          </td>
                          <td className="money text-right text-emerald-700">
                            {money(b.tips, currency)}
                          </td>
                          <td className="money text-right">
                            {b.unpaidBalance > 0 ? (
                              <span className="font-semibold text-amber-700">
                                {money(b.unpaidBalance, currency)}
                              </span>
                            ) : (
                              <span className="text-slate">—</span>
                            )}
                          </td>
                          <td className="text-right font-mono text-slate">
                            {b.occupiedTables}/{b.totalTables}
                          </td>
                          <td className="text-right font-mono">
                            {b.openCalls > 0 ? (
                              <Badge tone="amber">{b.openCalls}</Badge>
                            ) : (
                              <span className="text-slate">0</span>
                            )}
                          </td>
                          <td className="text-right font-mono text-midnight">
                            {b.feedbackAverage > 0 ? `${b.feedbackAverage.toFixed(1)}★` : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {/* Channel Mix, Payment Mix, and Top Selling Dishes */}
          <section className="grid gap-4 lg:grid-cols-3">
            <div className="u-surface u-surface-pad">
              <p className="label text-slate">Order channels</p>
              <h3 className="mt-0.5 font-heading text-base font-bold text-midnight">
                Where orders come from
              </h3>
              {data.byChannel.length === 0 ? (
                <p className="mt-4 text-sm text-slate">No orders in this period yet.</p>
              ) : (
                <div className="mt-4 space-y-3.5">
                  {data.byChannel.map((c) => {
                    const pct = Math.round((c.orders / channelTotal) * 100);
                    return (
                      <div key={c.key}>
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium text-midnight">{c.label}</span>
                          <span className="font-mono text-xs text-slate">
                            {c.orders} ({pct}%) · {money(c.revenue, currency)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-paper">
                          <div
                            className="h-full rounded-full bg-scan"
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="u-surface u-surface-pad">
              <p className="label text-slate">Payment mix</p>
              <h3 className="mt-0.5 font-heading text-base font-bold text-midnight">
                How guests paid
              </h3>
              {data.byPayment.length === 0 ? (
                <p className="mt-4 text-sm text-slate">No paid orders in this period yet.</p>
              ) : (
                <div className="mt-4 space-y-3.5">
                  {data.byPayment.map((p) => {
                    const pct = Math.round((p.revenue / paymentTotal) * 100);
                    return (
                      <div key={p.key}>
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium text-midnight">{p.label}</span>
                          <span className="font-mono text-xs text-slate">
                            {money(p.revenue, currency)} ({pct}%)
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-paper">
                          <div
                            className="h-full rounded-full bg-midnight"
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="u-surface u-surface-pad">
              <p className="label text-slate">Best sellers</p>
              <h3 className="mt-0.5 font-heading text-base font-bold text-midnight">Top dishes</h3>
              {data.topItems.length === 0 ? (
                <p className="mt-4 text-sm text-slate">Paid dishes will appear here.</p>
              ) : (
                <ol className="mt-4 space-y-2.5">
                  {data.topItems.slice(0, 6).map((item, idx) => (
                    <li
                      key={item.name}
                      className="flex items-center justify-between gap-3 rounded-xl bg-paper px-3 py-2 text-sm"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-white font-mono text-xs font-bold text-midnight ring-1 ring-midnight/10">
                          {idx + 1}
                        </span>
                        <span className="truncate font-medium text-midnight">{item.name}</span>
                      </div>
                      <span className="shrink-0 font-mono text-xs text-slate">
                        {item.qty}× ·{" "}
                        <strong className="text-midnight">{money(item.revenue, currency)}</strong>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        </>
      ) : (
        <EmptyState icon={<IconChart size={26} />} title="No overview data yet">
          Once orders start coming in across your tables or POS, your overall performance will
          appear here.
        </EmptyState>
      )}
    </div>
  );
}
