"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { PageHeader, downloadFile, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import { Badge, Button, EmptyState, Input, Select, SkeletonRows, useToast } from "@/components/ui";
import {
  IconDownload,
  IconPrinter,
  IconReceipt,
  IconSearch,
  IconSend,
} from "@/components/ui/icons";
import { api } from "@/lib/api";
import { API, money, when } from "@/lib/format";
import { loadKitchenPrefs } from "@/lib/kitchenPrefs";
import { useAccess } from "@/lib/rbac";
import { printGuestReceipt, type ThermalReceipt } from "@/lib/thermalPrint";
import { RefundSheet, type RefundTarget } from "@/components/dash/RefundSheet";

type Rec = {
  id: string;
  orderId: string;
  refundedAmount?: number;
  number: string;
  linkToken?: string;
  tableLabel: string;
  guestName: string;
  total: number;
  discount?: number;
  tip?: number;
  createdAt: string;
  paymentMethod: string;
};

const METHOD_OPTIONS = [
  { value: "all", label: "All payment methods" },
  { value: "mobile_money", label: "Mobile Money" },
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "counter", label: "Counter" },
];

export default function ReceiptsPage() {
  const toast = useToast();
  const { can } = useAccess();
  const currency = useCurrency();
  const filter = usePeriodBranch({ defaultPreset: "month" });
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [q, setQ] = useState("");
  const [method, setMethod] = useState("all");
  const [busy, setBusy] = useState("");
  const [refund, setRefund] = useState<RefundTarget | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const t = setTimeout(
      () => {
        const qs = filter.buildQuery({ q: q.trim() || undefined, method });
        staffApi<Rec[]>(`/api/receipts${qs}`)
          .then(setRows)
          .catch((e) => {
            setRows([]);
            toast.error(errText(e));
          });
      },
      q ? 250 : 0
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, method, filter.fromIso, filter.toIso, filter.branchId, version]);

  const summary = useMemo(() => {
    const list = rows ?? [];
    let total = 0;
    let discounts = 0;
    let tips = 0;
    for (const r of list) {
      total += r.total || 0;
      discounts += r.discount || 0;
      tips += r.tip || 0;
    }
    return { count: list.length, total, discounts, tips };
  }, [rows]);

  async function resend(r: Rec) {
    setBusy(r.id);
    try {
      await staffApi(`/api/receipts/${r.id}/resend`, {
        method: "POST",
        body: JSON.stringify({ channel: "sms" }),
      });
      toast.success(`Receipt ${r.number} is on its way.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function printThermal(r: Rec) {
    setBusy(`print:${r.id}`);
    try {
      const full = await api<ThermalReceipt>(
        `/api/r/${encodeURIComponent(r.linkToken || r.number)}`
      );
      const prefs = loadKitchenPrefs();
      await printGuestReceipt(full, { paperWidth: prefs.paperWidth });
      toast.success(`Receipt ${r.number} sent to ${prefs.paperWidth} printer.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function exportAs(format: "csv" | "pdf") {
    setBusy(format);
    try {
      const qs = filter.buildQuery({ format });
      await downloadFile(`${API}/api/statements${qs}`, `statement.${format}`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader
        title="Receipts"
        description={`Every paid order gets a numbered receipt. ${filter.periodLabel} · ${filter.activeBranchName}.`}
        actions={
          can("receipts.statements") ? (
            <>
              <Button
                variant="white"
                leading={<IconDownload size={18} />}
                loading={busy === "csv"}
                onClick={() => exportAs("csv")}
              >
                CSV
              </Button>
              <Button
                variant="white"
                leading={<IconDownload size={18} />}
                loading={busy === "pdf"}
                onClick={() => exportAs("pdf")}
              >
                PDF
              </Button>
            </>
          ) : null
        }
      />

      <PeriodBranchBar
        state={filter}
        className="mb-4"
        extra={
          <Select
            size="sm"
            aria-label="Filter by payment method"
            sheetTitle="Payment method"
            value={method}
            onChange={setMethod}
            options={METHOD_OPTIONS}
            className="min-w-[165px]"
          />
        }
      />

      {rows !== null ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="dash-stat">
            <p className="label text-slate">Total collected</p>
            <p className="dash-stat-value money">{money(summary.total, currency)}</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Receipts</p>
            <p className="dash-stat-value">{summary.count}</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Discounts given</p>
            <p className="dash-stat-value money">{money(summary.discounts, currency)}</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Guest tips</p>
            <p className="dash-stat-value money text-emerald-700">
              {money(summary.tips, currency)}
            </p>
          </div>
        </div>
      ) : null}

      <div className="mb-5 sm:max-w-md">
        <Input
          type="search"
          aria-label="Search receipts"
          placeholder="Number, table or name"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          start={<IconSearch size={18} />}
          enterKeyHint="search"
          autoComplete="off"
        />
      </div>
      {rows === null ? (
        <SkeletonRows rows={5} height={76} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<IconReceipt size={26} />}
          title={q || method !== "all" ? "No receipt matches" : "No receipts in this period"}
        >
          {q || method !== "all"
            ? "Try clearing the search or switching period / branch."
            : "Receipts appear here once orders are paid."}
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {rows.map((r) => (
            <li key={r.id} className="dash-row">
              <div className="min-w-0 flex-1">
                <Link
                  className="font-mono text-[15px] font-semibold text-scan hover:underline"
                  href={`/r/${r.linkToken || r.number}`}
                >
                  {r.number}
                </Link>
                <p className="truncate text-[13px] text-slate">
                  {r.guestName || "Guest"} · {r.tableLabel} · {when(r.createdAt)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                <span className="money text-[15px] font-semibold">{money(r.total, currency)}</span>
                {r.refundedAmount ? (
                  <Badge tone={r.refundedAmount >= r.total ? "red" : "amber"}>
                    {r.refundedAmount >= r.total
                      ? "Refunded"
                      : `${money(r.refundedAmount, currency)} refunded`}
                  </Badge>
                ) : null}
                {r.paymentMethod ? (
                  <Badge className="hidden capitalize sm:inline-flex">
                    {r.paymentMethod.replace(/_/g, " ")}
                  </Badge>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="soft"
                  icon
                  aria-label={`Print 80mm receipt ${r.number}`}
                  title="Print 80mm receipt"
                  loading={busy === `print:${r.id}`}
                  onClick={() => printThermal(r)}
                >
                  <IconPrinter size={17} />
                </Button>
                {can("receipts.send") ? (
                  <Button
                    size="sm"
                    variant="soft"
                    icon
                    aria-label={`Resend receipt ${r.number}`}
                    title="Resend by SMS"
                    loading={busy === r.id}
                    onClick={() => resend(r)}
                  >
                    <IconSend size={17} />
                  </Button>
                ) : null}
                {can("orders.refund") && (r.refundedAmount || 0) < r.total ? (
                  <Button
                    size="sm"
                    variant="soft"
                    onClick={() =>
                      setRefund({
                        orderId: r.orderId,
                        number: r.number,
                        total: r.total,
                        refunded: r.refundedAmount || 0,
                        currency,
                      })
                    }
                  >
                    Refund
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <RefundSheet
        target={refund}
        onClose={() => setRefund(null)}
        onDone={() => setVersion((v) => v + 1)}
      />
    </>
  );
}
