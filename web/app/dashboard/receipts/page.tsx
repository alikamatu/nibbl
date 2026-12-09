"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader, downloadFile, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import { Badge, Button, EmptyState, Input, SkeletonRows, useToast } from "@/components/ui";
import { IconDownload, IconReceipt, IconSearch, IconSend } from "@/components/ui/icons";
import { API, money, when } from "@/lib/format";

type Rec = {
  id: string;
  number: string;
  tableLabel: string;
  guestName: string;
  total: number;
  createdAt: string;
  paymentMethod: string;
};

export default function ReceiptsPage() {
  const toast = useToast();
  const currency = useCurrency();
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    const t = setTimeout(
      () => {
        staffApi<Rec[]>(`/api/receipts${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`)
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
  }, [q]);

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
    const from = new Date(Date.now() - 30 * 86400000).toISOString();
    const to = new Date().toISOString();
    try {
      await downloadFile(
        `${API}/api/statements?format=${format}&from=${from}&to=${to}`,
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
        description="Every paid order gets a numbered receipt. Statements cover the last 30 days."
        actions={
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
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
