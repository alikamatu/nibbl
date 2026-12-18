"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  isActiveOnlineOrder,
  OrderTracker,
  orderStatusMeta,
  type TrackedOnlineOrder,
} from "@/components/store/OrderTracker";
import { useStore } from "@/components/store/StoreFrame";
import { Alert, Badge, Button, EmptyState, Field, Input } from "@/components/ui";
import { IconArrowLeft, IconBag, IconChevronRight, IconSearch } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { money, when } from "@/lib/format";

type SavedOrder = { id: string; key: string; at: number };

const ME_KEY = "nibbl.store.me";
const trackPhoneKey = (slug: string) => `nibbl.store.${slug}.trackPhone`;

function loadSavedOrders(slug: string): Record<string, string> {
  try {
    const raw = JSON.parse(
      localStorage.getItem(`nibbl.store.${slug}.orders`) || "[]"
    ) as SavedOrder[];
    const map: Record<string, string> = {};
    for (const o of raw) {
      if (o?.id && o?.key) map[o.id] = o.key;
    }
    return map;
  } catch {
    return {};
  }
}

function TrackByPhone() {
  const { slug } = useParams<{ slug: string }>();
  const q = useSearchParams();
  const { data } = useStore();
  const [phone, setPhone] = useState("");
  const [queriedPhone, setQueriedPhone] = useState("");
  const [orders, setOrders] = useState<TrackedOnlineOrder[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedKeys, setSavedKeys] = useState<Record<string, string>>({});

  const lookup = useCallback(
    async (rawPhone: string, silent = false) => {
      const cleaned = rawPhone.trim();
      if (!cleaned) {
        if (!silent) setErr("Enter the phone number you used for your order.");
        return;
      }
      if (!silent) {
        setBusy(true);
        setErr("");
      }
      try {
        const list = await api<TrackedOnlineOrder[]>(
          `/api/s/${encodeURIComponent(slug)}/orders/lookup`,
          { method: "POST", body: JSON.stringify({ phone: cleaned }) }
        );
        setOrders(list);
        setQueriedPhone(cleaned);
        setErr("");
        try {
          sessionStorage.setItem(trackPhoneKey(slug), cleaned);
        } catch {
          /* ignore */
        }
        setSelectedId((prev) => {
          if (prev && list.some((x) => x.order.id === prev)) return prev;
          const active = list.find((x) => isActiveOnlineOrder(x.order.status));
          return active?.order.id || list[0]?.order.id || "";
        });
      } catch (e) {
        if (!silent) {
          setErr(e instanceof Error ? e.message : "We couldn't look up your order. Try again.");
        }
      } finally {
        if (!silent) setBusy(false);
      }
    },
    [slug]
  );

  // Restore saved order keys on this device, and prefill/auto-load phone if known.
  useEffect(() => {
    setSavedKeys(loadSavedOrders(slug));
    const fromQuery = q.get("phone")?.trim() || "";
    if (fromQuery) {
      setPhone(fromQuery);
      void lookup(fromQuery);
      return;
    }
    try {
      const recent = sessionStorage.getItem(trackPhoneKey(slug))?.trim() || "";
      if (recent) {
        setPhone(recent);
        void lookup(recent);
        return;
      }
      const savedMe = JSON.parse(localStorage.getItem(ME_KEY) || "null") as {
        phone?: string;
      } | null;
      if (savedMe?.phone) setPhone(savedMe.phone);
    } catch {
      /* ignore */
    }
  }, [slug, q, lookup]);

  // Keep live order status fresh while any order is still in progress.
  const hasActive = useMemo(
    () => Boolean(orders?.some((x) => isActiveOnlineOrder(x.order.status))),
    [orders]
  );
  useEffect(() => {
    if (!queriedPhone || !hasActive) return;
    const timer = setInterval(() => void lookup(queriedPhone, true), 10000);
    return () => clearInterval(timer);
  }, [queriedPhone, hasActive, lookup]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    void lookup(phone);
  }

  const selected = orders?.find((x) => x.order.id === selectedId) || orders?.[0] || null;
  const fullHrefFor = (id: string) => {
    const key = savedKeys[id];
    return key ? `/order/${slug}/track/${id}?key=${encodeURIComponent(key)}` : undefined;
  };

  return (
    <div className="grid gap-5 pb-8 pt-1">
      <Link href={`/order/${slug}`} className="u-btn u-btn-ghost u-btn-sm -ml-3 justify-self-start">
        <IconArrowLeft size={18} />
        <span>Menu</span>
      </Link>

      <div>
        <p className="label text-scan">Order status</p>
        <h1 className="guest-title mt-1 !text-[30px]">Track your order</h1>
        <p className="mt-1.5 text-[15px] leading-6 text-slate">
          Enter the phone number you used at checkout to see live updates.
        </p>
      </div>

      <form onSubmit={onSubmit} className="grid gap-3" noValidate>
        <Field label="Phone number" error={err} srLabel>
          <Input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="024 000 0000"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            maxLength={24}
            data-autofocus
          />
        </Field>
        <Button type="submit" size="lg" block loading={busy} leading={<IconSearch size={18} />}>
          Find my order
        </Button>
      </form>

      {orders && orders.length === 0 ? (
        <EmptyState icon={<IconBag size={26} />} title="No online orders found">
          We didn&apos;t find any orders for{" "}
          <span className="font-semibold text-midnight">{queriedPhone}</span>
          {data?.restaurant.name ? ` at ${data.restaurant.name}` : ""}. Check that it matches the
          number you entered at checkout.
        </EmptyState>
      ) : null}

      {selected ? (
        <div className="grid gap-5 pt-1">
          <OrderTracker
            tracked={selected}
            slug={slug}
            fullHref={fullHrefFor(selected.order.id)}
            compactHeading
          />

          {orders && orders.length > 1 ? (
            <section className="grid gap-2.5" aria-label="Recent orders">
              <h3 className="label text-slate">Other recent orders</h3>
              <ul className="u-surface dash-list overflow-hidden">
                {orders.map((item) => {
                  const o = item.order;
                  const meta = orderStatusMeta(o);
                  const active = o.id === selected.order.id;
                  return (
                    <li key={o.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(o.id);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        aria-current={active ? "true" : undefined}
                        className={`u-row-hover flex w-full items-center gap-3 p-4 text-left ${
                          active ? "bg-[rgba(46,91,255,0.05)]" : ""
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{o.number}</span>
                            <Badge tone={meta.tone}>{meta.label}</Badge>
                          </div>
                          <p className="mt-0.5 truncate text-[13px] text-slate">
                            {o.type === "delivery" ? "Delivery" : "Pickup"}
                            {o.createdAt ? ` · ${when(o.createdAt)}` : ""}
                          </p>
                        </div>
                        <span className="money shrink-0 text-[14px] font-semibold">
                          {money(o.total, item.restaurant.currency)}
                        </span>
                        <IconChevronRight size={18} className="shrink-0 text-slate" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {hasActive ? (
            <p className="text-center text-[13px] text-slate">
              This page refreshes automatically while your order is active.
            </p>
          ) : null}
        </div>
      ) : null}

      {err && orders ? <Alert tone="error">{err}</Alert> : null}
    </div>
  );
}

export default function TrackLookupPage() {
  return (
    <Suspense fallback={null}>
      <TrackByPhone />
    </Suspense>
  );
}
