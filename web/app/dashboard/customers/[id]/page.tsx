"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import { Badge, Button, EmptyState, Input, Skeleton, useToast } from "@/components/ui";
import { IconArrowLeft, IconReceipt, IconX } from "@/components/ui/icons";
import { money, when } from "@/lib/format";

type Data = {
  customer: {
    name: string;
    phone: string;
    email: string;
    tags: string[];
    visitCount: number;
    totalSpend: number;
    favouriteName: string;
    consent: boolean;
  };
  orders: {
    number: string;
    total: number;
    createdAt: string;
    tableLabel: string;
    paymentStatus?: string;
  }[];
};

const tone = (t: string) =>
  t === "regular" ? "lime" : t === "lapsed" ? "dark" : t === "new" ? "blue" : "neutral";

export default function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const currency = useCurrency();
  const [data, setData] = useState<Data | null>(null);
  const [missing, setMissing] = useState(false);
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    staffApi<Data>(`/api/customers/${id}`)
      .then(setData)
      .catch(() => setMissing(true));
  }, [id]);

  async function saveTags(tags: string[], done: string) {
    if (!data) return;
    setBusy(true);
    try {
      const customer = await staffApi<Data["customer"]>(`/api/customers/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ tags }),
      });
      setData({ ...data, customer });
      toast.success(done);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }
  function addTag(e: React.FormEvent) {
    e.preventDefault();
    const t = tag.trim().toLowerCase();
    if (!t || !data) return;
    setTag("");
    void saveTags(Array.from(new Set([...data.customer.tags, t])), `Tagged “${t}”.`);
  }

  const back = (
    <Link href="/dashboard/customers" className="u-btn u-btn-ghost u-btn-sm -ml-3 mb-2">
      <IconArrowLeft size={18} />
      <span>Customers</span>
    </Link>
  );

  if (missing)
    return (
      <>
        {back}
        <EmptyState title="That guest isn't here">
          They may have asked to be forgotten. Go back to the list to find someone else.
        </EmptyState>
      </>
    );
  if (!data)
    return (
      <>
        {back}
        <Skeleton className="h-12 w-64" />
        <div className="mt-6 grid grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 rounded-[24px]" />
          ))}
        </div>
      </>
    );

  const c = data.customer;
  return (
    <>
      {back}
      <PageHeader
        title={c.name || "Guest"}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {c.phone ? <span className="font-mono text-[14px]">{c.phone}</span> : null}
            {c.email ? <span className="text-[14px] text-slate">{c.email}</span> : null}
            <Badge tone={c.consent ? "green" : "neutral"} dot>
              {c.consent ? "Happy to hear from you" : "Asked not to be contacted"}
            </Badge>
          </span>
        }
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="dash-stat">
          <p className="label text-slate">Visits</p>
          <p className="dash-stat-value">{c.visitCount}</p>
        </div>
        <div className="dash-stat">
          <p className="label text-slate">Spend</p>
          <p className="dash-stat-value">{money(c.totalSpend, currency)}</p>
        </div>
        <div className="dash-stat col-span-2 sm:col-span-1">
          <p className="label text-slate">Favourite</p>
          <p className="dash-stat-value !text-[22px]">{c.favouriteName || "–"}</p>
        </div>
      </div>

      <section className="u-surface u-surface-pad mt-6">
        <h2 className="dash-section-title">Tags</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {c.tags.length ? (
            c.tags.map((t) => (
              <span key={t} className="inline-flex items-center">
                <Badge tone={tone(t)} className="!h-8 !pl-3 !pr-1 !text-[13px]">
                  {t}
                  <button
                    type="button"
                    className="grid h-6 w-6 place-items-center rounded-full hover:bg-black/10"
                    aria-label={`Remove tag ${t}`}
                    disabled={busy}
                    onClick={() =>
                      saveTags(
                        c.tags.filter((x) => x !== t),
                        `Removed “${t}”.`
                      )
                    }
                  >
                    <IconX size={13} />
                  </button>
                </Badge>
              </span>
            ))
          ) : (
            <p className="text-[15px] text-slate">No tags yet.</p>
          )}
        </div>
        <form onSubmit={addTag} className="mt-4 flex gap-2">
          <Input
            aria-label="New tag"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            placeholder="Add a tag, like birthday"
            maxLength={24}
            wrapClassName="flex-1"
          />
          <Button type="submit" variant="dark" loading={busy} disabled={!tag.trim()}>
            Add
          </Button>
        </form>
      </section>

      <h2 className="dash-section-title mb-3 mt-10">Visit history</h2>
      {data.orders.length === 0 ? (
        <EmptyState icon={<IconReceipt size={26} />} title="No visits yet" />
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {data.orders.map((o) => (
            <li key={o.number} className="dash-row">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{o.tableLabel}</p>
                <p className="text-[13px] text-slate">
                  {[o.number, when(o.createdAt)].filter(Boolean).join(" · ")}
                </p>
              </div>
              {o.paymentStatus ? (
                <Badge
                  tone={
                    o.paymentStatus === "paid"
                      ? "green"
                      : o.paymentStatus === "pay_later"
                        ? "amber"
                        : "neutral"
                  }
                  dot
                >
                  {o.paymentStatus === "paid"
                    ? "Paid"
                    : o.paymentStatus === "pay_later"
                      ? "Counter"
                      : "Unpaid"}
                </Badge>
              ) : null}
              <span className="money shrink-0 text-sm">{money(o.total, currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
