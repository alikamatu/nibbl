"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import { Alert, Badge, EmptyState, Input, SkeletonRows } from "@/components/ui";
import { IconChevronRight, IconSearch, IconUsers } from "@/components/ui/icons";
import { money, when } from "@/lib/format";

type Customer = {
  id: string;
  name: string;
  phone: string;
  email: string;
  visitCount: number;
  totalSpend: number;
  lastVisit?: string;
  tags: string[];
  favouriteName: string;
};

const tagTone = (t: string) =>
  t === "regular" ? "lime" : t === "lapsed" ? "dark" : t === "new" ? "blue" : "neutral";

export default function CustomersPage() {
  const currency = useCurrency();
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");

  // Search as you type, a beat after the last key.
  useEffect(() => {
    const t = setTimeout(
      () => {
        staffApi<Customer[]>(`/api/customers?q=${encodeURIComponent(q.trim())}`)
          .then((r) => {
            setRows(r);
            setErr("");
          })
          .catch((e) => setErr(errText(e)));
      },
      q ? 250 : 0
    );
    return () => clearTimeout(t);
  }, [q]);

  return (
    <>
      <PageHeader
        title="Customers"
        description="Guests who shared a number or email. Tags update from their visits."
      />
      <div className="mb-5 sm:max-w-md">
        <Input
          type="search"
          aria-label="Search customers"
          placeholder="Search by name or number"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          start={<IconSearch size={18} />}
          enterKeyHint="search"
          autoComplete="off"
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
          title={q ? "No one matches that" : "No customers yet"}
        >
          {q
            ? "Try part of a name or the last digits of a number."
            : "Guests who claim a coupon after paying appear here."}
        </EmptyState>
      ) : (
        <>
          {/* Phones and tablets: one row per guest. */}
          <ul className="u-surface dash-list overflow-hidden lg:hidden">
            {rows.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/dashboard/customers/${c.id}`}
                  className="dash-row u-row-hover active:bg-[rgba(11,31,51,0.04)]"
                >
                  <span className="dash-avatar dash-avatar-sm" aria-hidden="true">
                    {(c.name || "G").charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{c.name || "Guest"}</p>
                    <p className="truncate text-[13px] text-slate">
                      {c.visitCount} {c.visitCount === 1 ? "visit" : "visits"} ·{" "}
                      {money(c.totalSpend, currency)}
                      {c.lastVisit ? ` · ${when(c.lastVisit)}` : ""}
                    </p>
                  </div>
                  {c.tags[0] ? <Badge tone={tagTone(c.tags[0])}>{c.tags[0]}</Badge> : null}
                  <IconChevronRight size={18} className="shrink-0 text-slate" />
                </Link>
              </li>
            ))}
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
                    <td className="font-mono text-[13px]">{c.phone || c.email}</td>
                    <td className="font-mono">{c.visitCount}</td>
                    <td className="money">{money(c.totalSpend, currency)}</td>
                    <td className="text-slate">{when(c.lastVisit)}</td>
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
