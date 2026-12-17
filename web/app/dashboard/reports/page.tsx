"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, downloadFile, errText, staffApi, useStaff } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Select,
  Skeleton,
  SkeletonRows,
  useToast,
} from "@/components/ui";
import { IconDownload, IconReceipt, IconSend } from "@/components/ui/icons";
import { API, money } from "@/lib/format";

type Slice = { key: string; label: string; orders: number; sales: number };
type Sales = {
  orders: number;
  gross: number;
  refunds: number;
  refundCount: number;
  net: number;
  averageOrder: number;
  tips: number;
  discounts: number;
  tax: number;
  serviceCharge: number;
  deliveryFees: number;
};
type Report = {
  month: string;
  restaurantName: string;
  branchName?: string;
  currency: string;
  detailed: boolean;
  partial: boolean;
  sales: Sales;
  prev: Sales;
  byType: Slice[];
  byPayment: Slice[];
  byBranch?: Slice[];
  topItems: Slice[];
  weekdays: Slice[];
  hours: Slice[];
  days: Slice[];
  guests: { identified: number; new: number; returning: number };
  coupons: { issued: number; redeemed: number; discount: number };
  feedback: { count: number; average: number; low: number };
  delivery: {
    count: number;
    averageMinutes: number;
    averageKm: number;
    fees: number;
    riders?: Slice[];
  };
  generatedAt: string;
  sentAt?: string;
  sentTo?: number;
};
type Month = {
  month: string;
  label: string;
  partial: boolean;
  ready: boolean;
  net: number;
  orders: number;
  sentAt?: string;
};
type Branch = { id: string; name: string };

function change(curr: number, prev: number, hadPrev: boolean) {
  if (!hadPrev || !prev) return null;
  const p = ((curr - prev) / prev) * 100;
  return { text: `${p >= 0 ? "+" : "−"}${Math.abs(p).toFixed(1)}%`, up: p >= 0 };
}

function Reports() {
  const toast = useToast();
  const profile = useStaff();
  const q = useSearchParams();
  const [branchId, setBranchId] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [months, setMonths] = useState<Month[] | null>(null);
  const [month, setMonth] = useState(q.get("month") || "");
  const [report, setReport] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const qs = branchId ? `?branchId=${branchId}` : "";

  useEffect(() => {
    staffApi<Branch[]>("/api/branches")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, []);

  useEffect(() => {
    staffApi<Month[]>(`/api/reports${qs}`)
      .then((list) => {
        setMonths(list);
        // Default to the last finished month, or the one in the link.
        setMonth((m) =>
          m && list.some((x) => x.month === m)
            ? m
            : list.find((x) => !x.partial)?.month || list[0]?.month || ""
        );
      })
      .catch((e) => setErr(errText(e)));
  }, [qs]);

  const load = useCallback(async () => {
    if (!month) return;
    setLoading(true);
    setErr("");
    try {
      setReport(await staffApi<Report>(`/api/reports/${month}${qs}`));
    } catch (e) {
      setReport(null);
      setErr(errText(e));
    } finally {
      setLoading(false);
    }
  }, [month, qs]);
  useEffect(() => {
    void load();
  }, [load]);

  async function download() {
    if (!report) return;
    setBusy("pdf");
    try {
      await downloadFile(
        `${API}/api/reports/${report.month}/pdf${qs}`,
        `report-${report.month}.pdf`
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function emailMe() {
    if (!report) return;
    setBusy("email");
    try {
      const res = await staffApi<{ message: string }>(`/api/reports/${report.month}/email${qs}`, {
        method: "POST",
        body: "{}",
      });
      toast.success(res.message);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  const cur = report?.currency || profile?.restaurant.currency || "GHS";
  const m = (v: number) => money(v, cur);
  // A month in progress isn't compared with a whole month: it would mislead.
  const hadPrev = (report?.prev.orders || 0) > 0 && !report?.partial;
  const maxDay = useMemo(() => Math.max(1, ...(report?.days || []).map((d) => d.sales)), [report]);
  const maxWeekday = useMemo(
    () => Math.max(1, ...(report?.weekdays || []).map((d) => d.sales)),
    [report]
  );
  const maxHour = useMemo(
    () => Math.max(1, ...(report?.hours || []).map((d) => d.sales)),
    [report]
  );

  return (
    <>
      <PageHeader
        title="Monthly reports"
        description="Each finished month is kept as it was sent. Owners get it by email on the 1st, with the PDF attached."
        actions={
          report ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="white"
                leading={<IconSend size={18} />}
                loading={busy === "email"}
                onClick={emailMe}
              >
                Email me
              </Button>
              <Button
                leading={<IconDownload size={18} />}
                loading={busy === "pdf"}
                onClick={download}
              >
                Download PDF
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="mb-5 flex flex-wrap gap-3">
        {months && months.length > 0 ? (
          <div className="min-w-[220px]">
            <Select
              aria-label="Month"
              value={month}
              onChange={setMonth}
              sheetTitle="Month"
              options={months.map((x) => ({
                value: x.month,
                label: x.partial ? `${x.label} (so far)` : x.label,
                description: x.ready ? `${m(x.net)} · ${x.orders} orders` : undefined,
              }))}
            />
          </div>
        ) : null}
        {branches.length > 1 ? (
          <div className="min-w-[200px]">
            <Select
              aria-label="Branch"
              value={branchId}
              onChange={setBranchId}
              sheetTitle="Branch"
              options={[
                { value: "", label: "All branches" },
                ...branches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          </div>
        ) : null}
      </div>

      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}
      {months && months.length === 0 ? (
        <EmptyState icon={<IconReceipt size={26} />} title="No reports yet">
          Your first report arrives on the 1st of next month.
        </EmptyState>
      ) : loading || (!report && !err) ? (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[104px] rounded-[20px]" />
            ))}
          </div>
          <SkeletonRows rows={3} height={120} />
        </div>
      ) : report ? (
        <div className="grid gap-6">
          {report.partial ? (
            <Alert tone="info">
              This month isn&apos;t over yet: these are the figures so far. The final report is kept
              on the 1st.
            </Alert>
          ) : report.sentAt ? (
            <p className="text-[14px] text-slate">
              Emailed to {report.sentTo} {report.sentTo === 1 ? "person" : "people"} on{" "}
              {new Date(report.sentAt).toLocaleDateString(undefined, {
                day: "numeric",
                month: "long",
              })}
              .
            </p>
          ) : null}

          <section className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Headline figures">
            <Tile
              label="Takings after refunds"
              value={m(report.sales.net)}
              delta={change(report.sales.net, report.prev.net, hadPrev)}
            />
            <Tile
              label="Orders"
              value={String(report.sales.orders)}
              delta={change(report.sales.orders, report.prev.orders, hadPrev)}
            />
            <Tile
              label="Average order"
              value={m(report.sales.averageOrder)}
              delta={change(report.sales.averageOrder, report.prev.averageOrder, hadPrev)}
            />
            <Tile
              label="Refunds"
              value={m(report.sales.refunds)}
              note={`${report.sales.refundCount} refund${report.sales.refundCount === 1 ? "" : "s"}`}
            />
          </section>

          <section className="u-surface u-surface-pad" aria-label="Sales by day">
            <h2 className="dash-section-title mb-4">Sales by day</h2>
            <div
              className="flex h-36 items-end gap-[2px]"
              role="img"
              aria-label="Daily sales chart"
            >
              {report.days.map((d) => (
                <div
                  key={d.key}
                  className="flex-1 rounded-t-[3px] bg-scan"
                  style={{ height: `${Math.max(d.sales ? 3 : 0, (d.sales / maxDay) * 100)}%` }}
                  title={`${d.label}: ${m(d.sales)} · ${d.orders} orders`}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[12px] text-slate">
              <span>{report.days[0]?.label}</span>
              <span>{report.days[report.days.length - 1]?.label}</span>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="u-surface u-surface-pad" aria-label="Money">
              <h2 className="dash-section-title mb-3">Money</h2>
              <dl className="grid gap-0">
                <Ledger k="Gross sales" v={m(report.sales.gross)} />
                <Ledger k="Refunds given" v={`−${m(report.sales.refunds)}`} />
                <Ledger k="Takings after refunds" v={m(report.sales.net)} strong />
                <Ledger k="Includes tips" v={m(report.sales.tips)} />
                <Ledger k="Includes tax" v={m(report.sales.tax)} />
                <Ledger k="Includes service charge" v={m(report.sales.serviceCharge)} />
                <Ledger k="Includes delivery fees" v={m(report.sales.deliveryFees)} />
                <Ledger k="Discounts given" v={m(report.sales.discounts)} />
              </dl>
            </section>
            <section className="u-surface u-surface-pad" aria-label="Best sellers">
              <h2 className="dash-section-title mb-3">Best-selling dishes</h2>
              <Shares rows={report.topItems} money={m} countLabel="sold" byCount />
            </section>
            <section className="u-surface u-surface-pad" aria-label="How orders came in">
              <h2 className="dash-section-title mb-3">How orders came in</h2>
              <Shares rows={report.byType} money={m} countLabel="orders" />
              <h3 className="mb-2 mt-5 text-[14px] font-semibold text-slate">How guests paid</h3>
              <Shares rows={report.byPayment} money={m} countLabel="orders" />
            </section>
            <section className="u-surface u-surface-pad" aria-label="Busiest times">
              <h2 className="dash-section-title mb-3">Busiest days</h2>
              <ul className="grid gap-1.5">
                {report.weekdays.map((d) => (
                  <li key={d.key} className="flex items-center gap-3 text-[14px]">
                    <span className="w-10 shrink-0 text-slate">{d.label.slice(0, 3)}</span>
                    <span
                      className="h-2.5 rounded-full bg-scan"
                      style={{ width: `${(d.sales / maxWeekday) * 70}%` }}
                    />
                    <span className="money ml-auto shrink-0">{m(d.sales)}</span>
                  </li>
                ))}
              </ul>
              <h3 className="mb-2 mt-5 text-[14px] font-semibold text-slate">By hour</h3>
              <div className="flex h-20 items-end gap-[2px]" role="img" aria-label="Sales by hour">
                {report.hours.map((h) => (
                  <div
                    key={h.key}
                    className="flex-1 rounded-t-[2px] bg-midnight/80"
                    style={{ height: `${(h.sales / maxHour) * 100}%` }}
                    title={`${h.label}: ${m(h.sales)}`}
                  />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[12px] text-slate">
                <span>00:00</span>
                <span>12:00</span>
                <span>23:00</span>
              </div>
            </section>
            <section className="u-surface u-surface-pad" aria-label="Guests and feedback">
              <h2 className="dash-section-title mb-3">Guests, offers and feedback</h2>
              <dl>
                {report.detailed ? (
                  <>
                    <Ledger k="Guests who left a number" v={String(report.guests.identified)} />
                    <Ledger
                      k="New / returning"
                      v={`${report.guests.new} / ${report.guests.returning}`}
                    />
                  </>
                ) : null}
                <Ledger
                  k="Coupon codes issued / used"
                  v={`${report.coupons.issued} / ${report.coupons.redeemed}`}
                />
                <Ledger
                  k="Ratings"
                  v={
                    report.feedback.count
                      ? `${report.feedback.average.toFixed(1)} from ${report.feedback.count}`
                      : "None"
                  }
                />
                {report.feedback.low ? (
                  <Ledger k="Low ratings (2 or less)" v={String(report.feedback.low)} />
                ) : null}
              </dl>
              {!report.detailed ? (
                <p className="mt-3 text-[13px] text-slate">
                  Guest trends, branch and rider detail are part of Pro.
                </p>
              ) : null}
            </section>
            {report.delivery.count ? (
              <section className="u-surface u-surface-pad" aria-label="Delivery">
                <h2 className="dash-section-title mb-3">Delivery</h2>
                <dl>
                  <Ledger k="Deliveries" v={String(report.delivery.count)} />
                  <Ledger k="Delivery fees" v={m(report.delivery.fees)} />
                  {report.delivery.averageKm ? (
                    <Ledger k="Average distance" v={`${report.delivery.averageKm.toFixed(1)} km`} />
                  ) : null}
                  {report.delivery.averageMinutes ? (
                    <Ledger
                      k="Average time, payment to door"
                      v={`${report.delivery.averageMinutes} min`}
                    />
                  ) : null}
                </dl>
                {report.delivery.riders?.length ? (
                  <>
                    <h3 className="mb-2 mt-5 text-[14px] font-semibold text-slate">By rider</h3>
                    <Shares
                      rows={report.delivery.riders}
                      money={m}
                      countLabel="deliveries"
                      byCount
                    />
                  </>
                ) : null}
              </section>
            ) : null}
            {report.byBranch?.length ? (
              <section className="u-surface u-surface-pad" aria-label="Branches">
                <h2 className="dash-section-title mb-3">Branches</h2>
                <Shares rows={report.byBranch} money={m} countLabel="orders" />
              </section>
            ) : null}
          </div>
          <p className="text-[13px] text-slate">
            Gross sales are paid orders placed in the month, including tax, tips, service charge and
            delivery fees. Refunds count in the month they were given, so a past month&apos;s report
            never changes.
          </p>
        </div>
      ) : null}
    </>
  );
}

function Tile({
  label,
  value,
  delta,
  note,
}: {
  label: string;
  value: string;
  delta?: { text: string; up: boolean } | null;
  note?: string;
}) {
  return (
    <div className="u-surface p-4">
      <p className="text-[13px] text-slate">{label}</p>
      <p className="money mt-1 break-words text-[20px] font-bold leading-7">{value}</p>
      {delta ? (
        <Badge tone={delta.up ? "green" : "red"} className="mt-1">
          {delta.text} vs last month
        </Badge>
      ) : (
        <p className="mt-1 text-[12px] text-slate">{note || "Compared once the month is over"}</p>
      )}
    </div>
  );
}

function Ledger({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[rgba(11,31,51,0.07)] py-2 last:border-0">
      <dt className={`text-[14px] ${strong ? "font-semibold" : "text-slate"}`}>{k}</dt>
      <dd className={`money text-[14px] ${strong ? "font-bold" : ""}`}>{v}</dd>
    </div>
  );
}

function Shares({
  rows,
  money: m,
  countLabel,
  byCount,
}: {
  rows: Slice[];
  money: (v: number) => string;
  countLabel: string;
  byCount?: boolean;
}) {
  if (!rows.length) return <p className="text-[14px] text-slate">Nothing this month.</p>;
  const max = Math.max(1, ...rows.map((r) => (byCount ? r.orders : r.sales)));
  return (
    <ul className="grid gap-2">
      {rows.map((r) => (
        <li key={r.key} className="relative overflow-hidden rounded-[10px] px-3 py-2">
          <span
            className="absolute inset-y-0 left-0 bg-[rgba(46,91,255,0.1)]"
            style={{ width: `${((byCount ? r.orders : r.sales) / max) * 100}%` }}
            aria-hidden="true"
          />
          <span className="relative flex items-center gap-3 text-[14px]">
            <span className="min-w-0 flex-1 truncate font-medium" title={r.label}>
              {r.label}
            </span>
            <span className="shrink-0 text-right leading-tight">
              <span className="money block">{m(r.sales)}</span>
              <span className="block text-[12px] text-slate">
                {r.orders} {countLabel}
              </span>
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={null}>
      <Reports />
    </Suspense>
  );
}
