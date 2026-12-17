"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Skeleton } from "@/components/ui";
import { IconCheckCircle, IconPin, IconReceipt } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { money } from "@/lib/format";
import { directionsUrl, km } from "@/lib/geo";

type Tracked = {
  order: {
    id: string;
    number: string;
    type: "pickup" | "delivery";
    status: string;
    paymentStatus: string;
    total: number;
    refundedAmount?: number;
    lines: { id: string; name: string; qty: number; lineTotal: number }[];
    fulfilment?: {
      readyBy: string;
      scheduledFor?: string;
      address?: string;
      landmark?: string;
      distanceKm?: number;
      deliveryFee?: number;
      riderName?: string;
    };
  };
  branch: {
    name: string;
    address: string;
    phone?: string;
    location?: { lat: number; lng: number };
  };
  restaurant: { name: string; currency: string; phone?: string };
  receiptRef?: string;
};

const STEPS = {
  pickup: [
    { key: "paid", label: "Paid" },
    { key: "preparing", label: "Being prepared" },
    { key: "ready", label: "Ready to collect" },
    { key: "served", label: "Collected" },
  ],
  delivery: [
    { key: "paid", label: "Paid" },
    { key: "preparing", label: "Being prepared" },
    { key: "out_for_delivery", label: "On its way" },
    { key: "served", label: "Delivered" },
  ],
};

function stepIndex(t: Tracked["order"]) {
  const order = ["new", "preparing", "ready", "out_for_delivery", "served"];
  const at = order.indexOf(t.status);
  if (t.type === "delivery") {
    if (t.status === "served") return 3;
    if (t.status === "out_for_delivery") return 2;
    return at >= 1 ? 1 : 0; // ready counts as still being prepared for delivery
  }
  if (t.status === "served") return 3;
  if (t.status === "ready") return 2;
  return at >= 1 ? 1 : 0;
}

function Track() {
  const { slug, id } = useParams<{ slug: string; id: string }>();
  const q = useSearchParams();
  const key = q.get("key") || "";
  const reference = q.get("reference") || "";
  const [t, setT] = useState<Tracked | null>(null);
  const [err, setErr] = useState("");
  const [paying, setPaying] = useState("");

  const load = useCallback(async () => {
    try {
      setT(await api<Tracked>(`/api/s/${slug}/orders/${id}?key=${encodeURIComponent(key)}`));
      setErr("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "We couldn't load your order.");
    }
  }, [slug, id, key]);

  useEffect(() => {
    (async () => {
      // Back from Paystack: confirm the payment before showing the order.
      if (reference) {
        await api(`/api/payments/verify?reference=${encodeURIComponent(reference)}`).catch(
          () => undefined
        );
      }
      await load();
    })();
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
  }, [load, reference]);

  async function pay(channel: "card" | "mobile_money") {
    setPaying(channel);
    try {
      const res = await api<{ authorizationUrl?: string }>(`/api/s/${slug}/orders/${id}/pay`, {
        method: "POST",
        body: JSON.stringify({ key, channel }),
      });
      if (res.authorizationUrl) window.location.assign(res.authorizationUrl);
      else await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Payment didn't start. Try again.");
    } finally {
      setPaying("");
    }
  }

  if (err && !t)
    return (
      <Alert tone="error" className="mt-6">
        {err}
      </Alert>
    );
  if (!t) {
    return (
      <div className="grid gap-3 pt-4" role="status" aria-label="Loading your order">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-40 rounded-[24px]" />
      </div>
    );
  }

  const o = t.order;
  const cur = t.restaurant.currency;
  const f = o.fulfilment;
  const time = (iso?: string) =>
    iso ? new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";
  const awaiting = o.status === "awaiting_payment";
  const cancelled = o.status === "cancelled";
  const steps = STEPS[o.type] || STEPS.pickup;
  const at = stepIndex(o);
  const phone = t.branch.phone || t.restaurant.phone;

  return (
    <div className="grid gap-5 pb-8 pt-2">
      <div>
        <p className="label text-scan">Order {o.number}</p>
        <h1 className="guest-title !text-[30px]">
          {cancelled
            ? "Order cancelled"
            : awaiting
              ? "Finish paying"
              : o.status === "served"
                ? o.type === "delivery"
                  ? "Delivered. Enjoy!"
                  : "Collected. Enjoy!"
                : o.type === "delivery"
                  ? `Arriving about ${time(f?.readyBy)}`
                  : `Ready about ${time(f?.readyBy)}`}
        </h1>
      </div>

      {awaiting ? (
        <div className="grid gap-3">
          <Alert tone="warning">
            Your order isn&apos;t paid yet, so the kitchen hasn&apos;t started. Unpaid orders are
            cancelled after 45 minutes.
          </Alert>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              size="lg"
              loading={paying === "mobile_money"}
              onClick={() => pay("mobile_money")}
            >
              Pay with mobile money
            </Button>
            <Button
              size="lg"
              variant="dark"
              loading={paying === "card"}
              onClick={() => pay("card")}
            >
              Pay with card
            </Button>
          </div>
        </div>
      ) : null}

      {cancelled ? (
        <Alert tone={o.refundedAmount ? "info" : "warning"}>
          {o.refundedAmount
            ? `${money(o.refundedAmount, cur)} is being refunded to how you paid. It can take a few days to appear.`
            : "This order was cancelled. Nothing was charged."}
        </Alert>
      ) : null}

      {!awaiting && !cancelled ? (
        <ol className="u-surface grid gap-0 p-5" aria-label="Order progress">
          {steps.map((s, i) => (
            <li
              key={s.key}
              className="flex items-center gap-3 py-2"
              aria-current={i === at ? "step" : undefined}
            >
              <span
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-bold ${
                  i <= at ? "bg-scan text-white" : "bg-[rgba(11,31,51,0.06)] text-slate"
                }`}
              >
                {i < at ? <IconCheckCircle size={16} /> : i + 1}
              </span>
              <span className={i === at ? "font-semibold" : i < at ? "" : "text-slate"}>
                {s.label}
              </span>
              {i === at && o.status !== "served" ? (
                <Badge tone="blue" live dot>
                  Now
                </Badge>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}

      {o.type === "delivery" && f ? (
        <section className="u-surface grid gap-1 p-5" aria-label="Delivery">
          <p className="font-semibold">Delivering to</p>
          <p className="text-[15px]">{f.address}</p>
          {f.landmark ? <p className="text-[14px] text-slate">{f.landmark}</p> : null}
          <p className="text-[13px] text-slate">
            From {t.branch.name}
            {f.distanceKm ? ` · ${km(f.distanceKm)}` : ""}
            {f.riderName && o.status === "out_for_delivery" ? ` · with ${f.riderName}` : ""}
          </p>
        </section>
      ) : (
        <section className="u-surface grid gap-1 p-5" aria-label="Pickup">
          <p className="font-semibold">Collect from {t.branch.name}</p>
          <p className="text-[15px]">{t.branch.address}</p>
          {t.branch.location ? (
            <a
              className="mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold text-scan hover:underline"
              href={directionsUrl(t.branch.location)}
              target="_blank"
              rel="noreferrer"
            >
              <IconPin size={16} /> Directions
            </a>
          ) : null}
        </section>
      )}

      <section className="u-surface p-5" aria-label="Items">
        <ul className="grid gap-1.5">
          {o.lines.map((l) => (
            <li key={l.id} className="flex justify-between text-[15px]">
              <span>
                {l.qty} × {l.name}
              </span>
              <span className="money">{money(l.lineTotal, cur)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex justify-between border-t border-[rgba(11,31,51,0.1)] pt-3 font-semibold">
          <span>Total</span>
          <span className="money">{money(o.total, cur)}</span>
        </div>
      </section>

      <div className="grid gap-2 sm:grid-cols-2">
        {t.receiptRef ? (
          <Link href={`/r/${t.receiptRef}`} className="u-btn u-btn-soft u-btn-lg">
            <IconReceipt size={18} />
            <span>Receipt</span>
          </Link>
        ) : null}
        {phone ? (
          <a href={`tel:${phone}`} className="u-btn u-btn-white u-btn-lg">
            Call {t.restaurant.name}
          </a>
        ) : null}
      </div>
      <p className="text-center text-[13px] text-slate">
        Keep this page: it updates by itself.{" "}
        <Link className="font-semibold text-scan" href={`/order/${slug}`}>
          Order again
        </Link>
      </p>
    </div>
  );
}

export default function TrackPage() {
  return (
    <Suspense fallback={null}>
      <Track />
    </Suspense>
  );
}
