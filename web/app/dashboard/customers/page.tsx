"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  ChipGroup,
  EmptyState,
  Input,
  Select,
  SkeletonRows,
  useToast,
} from "@/components/ui";
import { IconChevronRight, IconDownload, IconSearch, IconUsers } from "@/components/ui/icons";
import { money, when } from "@/lib/format";

type Customer = {
  id: string;
  name: string;
  phone: string;
  email: string;
  consent: boolean;
  visitCount: number;
  totalSpend: number;
  lastVisit?: string;
  createdAt?: string;
  tags: string[];
  favouriteName: string;
};

const tagTone = (t: string) =>
  t === "regular" ? "lime" : t === "lapsed" ? "dark" : t === "new" ? "blue" : "neutral";

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const SORT_OPTIONS = [
  { value: "recent", label: "Sort: Most recent" },
  { value: "spend", label: "Sort: Highest spend" },
  { value: "visits", label: "Sort: Most visits" },
];

export default function CustomersPage() {
  const currency = useCurrency();
  const toast = useToast();
  const periodFilter = usePeriodBranch({ defaultPreset: "all" });
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [sortBy, setSortBy] = useState("recent");
  const [err, setErr] = useState("");

  // Search and filter as you type, a beat after the last key.
  useEffect(() => {
    const t = setTimeout(
      () => {
        const qs = periodFilter.buildQuery({
          q: q.trim() || undefined,
          tag: tag || undefined,
          sort: sortBy,
        });
        staffApi<Customer[]>(`/api/customers${qs}`)
          .then((r) => {
            setRows(r);
            setErr("");
          })
          .catch((e) => setErr(errText(e)));
      },
      q ? 250 : 0
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, tag, sortBy, periodFilter.fromIso, periodFilter.toIso, periodFilter.branchId]);

  const stats = useMemo(() => {
    const list = rows ?? [];
    let returning = 0;
    let totalSpend = 0;
    let optedIn = 0;
    for (const c of list) {
      if (c.visitCount >= 2) returning++;
      totalSpend += c.totalSpend || 0;
      if (c.consent) optedIn++;
    }
    return { total: list.length, returning, totalSpend, optedIn };
  }, [rows]);

  function exportCsv() {
    if (!rows || rows.length === 0) return;
    const header = [
      "Name",
      "Phone",
      "Email",
      "Visits",
      `Total Spend (${currency})`,
      "Favourite",
      "Last Visit",
      "Tags",
      "Marketing Consent",
    ];
    const lines = [
      header.map(csvCell).join(","),
      ...rows.map((c) =>
        [
          c.name || "Guest",
          c.phone || "",
          c.email || "",
          c.visitCount,
          (c.totalSpend / 100).toFixed(2),
          c.favouriteName || "",
          c.lastVisit || c.createdAt || "",
          c.tags.join("; "),
          c.consent ? "Yes" : "No",
        ]
          .map(csvCell)
          .join(",")
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `nibbl-customers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    toast.success(`Exported ${rows.length} customer${rows.length === 1 ? "" : "s"}.`);
  }

  return (
    <>
      <PageHeader
        title="Customers"
        description={`Guests who shared a phone number or email. ${periodFilter.periodLabel} · ${periodFilter.activeBranchName}.`}
        actions={
          <Button
            variant="soft"
            size="sm"
            leading={<IconDownload size={16} />}
            disabled={!rows || rows.length === 0}
            onClick={exportCsv}
          >
            Export CSV
          </Button>
        }
      />

      <PeriodBranchBar
        state={periodFilter}
        allowAll
        className="mb-4"
        extra={
          <Select
            size="sm"
            aria-label="Sort customers"
            sheetTitle="Sort customers"
            value={sortBy}
            onChange={setSortBy}
            options={SORT_OPTIONS}
            className="min-w-[165px]"
          />
        }
      />

      {rows !== null ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="dash-stat">
            <p className="label text-slate">Total guests</p>
            <p className="dash-stat-value">{stats.total}</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Returning guests</p>
            <p className="dash-stat-value">
              {stats.returning}
              {stats.total > 0 ? (
                <span className="ml-1.5 font-mono text-xs font-medium text-slate">
                  ({Math.round((stats.returning / stats.total) * 100)}%)
                </span>
              ) : null}
            </p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Combined spend</p>
            <p className="dash-stat-value money">{money(stats.totalSpend, currency)}</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Marketing opted-in</p>
            <p className="dash-stat-value text-scan">{stats.optedIn}</p>
          </div>
        </div>
      ) : null}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="sm:w-full sm:max-w-md">
          <Input
            type="search"
            aria-label="Search customers"
            placeholder="Search by name, phone or email"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            start={<IconSearch size={18} />}
            enterKeyHint="search"
            autoComplete="off"
          />
        </div>
        <ChipGroup
          label="Filter by segment"
          value={tag}
          onChange={setTag}
          options={[
            { value: "", label: "All" },
            { value: "new", label: "New" },
            { value: "regular", label: "Regular" },
            { value: "lapsed", label: "Lapsed" },
          ]}
        />
      </div>
      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}

      {rows === null ? (
        <SkeletonRows rows={5} height={76} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<IconUsers size={26} />}
          title={q || tag ? "No one matches that" : "No customers yet"}
        >
          {q || tag
            ? "Try a different search or switch the filter back to All."
            : "Guests who save their details on the menu, at checkout, or after paying appear here."}
        </EmptyState>
      ) : (
        <>
          {/* Phones and tablets: one row per guest. */}
          <ul className="u-surface dash-list overflow-hidden lg:hidden">
            {rows.map((c) => {
              const contact = [c.phone, c.email].filter(Boolean).join(" · ");
              return (
                <li key={c.id}>
                  <Link
                    href={`/dashboard/customers/${c.id}`}
                    className="dash-row u-row-hover active:bg-[rgba(11,31,51,0.04)]"
                  >
                    <span className="dash-avatar dash-avatar-sm" aria-hidden="true">
                      {(c.name || c.email || "G").charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{c.name || "Guest"}</p>
                      {contact ? (
                        <p className="truncate font-mono text-[12px] text-slate">{contact}</p>
                      ) : null}
                      <p className="truncate text-[13px] text-slate">
                        {c.visitCount} {c.visitCount === 1 ? "visit" : "visits"} ·{" "}
                        {money(c.totalSpend, currency)}
                        {c.lastVisit
                          ? ` · ${when(c.lastVisit)}`
                          : c.createdAt
                            ? ` · Joined ${when(c.createdAt)}`
                            : ""}
                      </p>
                    </div>
                    {c.tags[0] ? <Badge tone={tagTone(c.tags[0])}>{c.tags[0]}</Badge> : null}
                    <IconChevronRight size={18} className="shrink-0 text-slate" />
                  </Link>
                </li>
              );
            })}
          </ul>

          {/* Desktop: a full table. */}
          <div className="u-surface hidden overflow-hidden lg:block">
            <table className="dash-table">
              <thead>
                <tr>
                  <th scope="col">Guest</th>
                  <th scope="col">Contact</th>
                  <th scope="col">Visits</th>
                  <th scope="col">Spend</th>
                  <th scope="col">Last visit</th>
                  <th scope="col">Tags</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link
                        className="font-semibold text-midnight hover:text-scan"
                        href={`/dashboard/customers/${c.id}`}
                      >
                        {c.name || "Guest"}
                      </Link>
                      {c.favouriteName ? (
                        <div className="text-[13px] text-slate">Loves {c.favouriteName}</div>
                      ) : null}
                    </td>
                    <td>
                      {c.phone ? <div className="font-mono text-[13px]">{c.phone}</div> : null}
                      {c.email ? (
                        <div className="text-[13px] text-slate">{c.email}</div>
                      ) : !c.phone ? (
                        <span className="text-[13px] text-slate">–</span>
                      ) : null}
                    </td>
                    <td className="font-mono">{c.visitCount}</td>
                    <td className="money">{money(c.totalSpend, currency)}</td>
                    <td className="text-slate">
                      {c.lastVisit
                        ? when(c.lastVisit)
                        : c.createdAt
                          ? `Joined ${when(c.createdAt)}`
                          : "–"}
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {c.tags.map((t) => (
                          <Badge key={t} tone={tagTone(t)}>
                            {t}
                          </Badge>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
