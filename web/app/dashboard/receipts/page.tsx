"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader, downloadFile, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import {
  Badge,
  Button,
  DateRangePicker,
  EmptyState,
  Input,
  SkeletonRows,
  formatCompactRange,
  useToast,
} from "@/components/ui";
import { IconDownload, IconReceipt, IconSearch, IconSend } from "@/components/ui/icons";
import { API, money, when } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type Rec = {
  id: string;
  number: string;
  tableLabel: string;
  guestName: string;
  total: number;
  createdAt: string;
  paymentMethod: string;
};

function defaultReceiptRange() {
  const to = new Date();
  to.setHours(0, 0, 0, 0);
  const from = new Date(to);
  from.setDate(from.getDate() - 29);
  return { from, to };
}

export default function ReceiptsPage() {
  const toast = useToast();
  const { can } = useAccess();
  const currency = useCurrency();
  const [range, setRange] = useState(defaultReceiptRange);
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");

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

  useEffect(() => {
    const t = setTimeout(
      () => {
        const params = new URLSearchParams({ from: fromIso, to: toIso });
        if (q.trim()) params.set("q", q.trim());
        staffApi<Rec[]>(`/api/receipts?${params.toString()}`)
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
  }, [q, fromIso, toIso]);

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

  async function exportAs(format: "csv" | "pdf") {
    setBusy(format);
    try {
      await downloadFile(
        `${API}/api/statements?format=${format}&from=${fromIso}&to=${toIso}`,
        `statement.${format}`
      );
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
        description={`Every paid order gets a numbered receipt. Showing ${formatCompactRange(range.from, range.to)}.`}
        actions={
          <>
            <DateRangePicker value={range} onChange={setRange} maxDate={new Date()} />
            {can("receipts.statements") ? (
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
            ) : null}
          </>
        }
      />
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
          title={q ? "No receipt matches" : "No receipts yet"}
        >
          {q
            ? "Try the receipt number, like NBL-000482."
            : "Receipts appear here once orders are paid."}
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {rows.map((r) => (
            <li key={r.id} className="dash-row">
              <div className="min-w-0 flex-1">
                <Link
                  className="font-mono text-[15px] font-semibold text-scan hover:underline"
                  href={`/r/${r.number}`}
                >
                  {r.number}
                </Link>
                <p className="truncate text-[13px] text-slate">
                  {r.guestName || "Guest"} · {r.tableLabel} · {when(r.createdAt)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                <span className="money text-[15px] font-semibold">{money(r.total, currency)}</span>
                {r.paymentMethod ? (
                  <Badge className="hidden capitalize sm:inline-flex">
                    {r.paymentMethod.replace(/_/g, " ")}
                  </Badge>
                ) : null}
              </div>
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
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
