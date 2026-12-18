"use client";

import Link from "next/link";
import { Alert, Badge, Button } from "@/components/ui";
import { IconCheckCircle, IconPin, IconReceipt } from "@/components/ui/icons";
import { money } from "@/lib/format";
import { directionsUrl, km } from "@/lib/geo";

export type TrackedOnlineOrder = {
  order: {
    id: string;
    number: string;
    type: "pickup" | "delivery";
    status: string;
    paymentStatus: string;
    total: number;
    refundedAmount?: number;
    createdAt?: string;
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
    mapsUrl?: string;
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

function stepIndex(o: TrackedOnlineOrder["order"]) {
  const order = ["new", "preparing", "ready", "out_for_delivery", "served"];
  const at = order.indexOf(o.status);
  if (o.type === "delivery") {
    if (o.status === "served") return 3;
    if (o.status === "out_for_delivery") return 2;
    return at >= 1 ? 1 : 0; // ready counts as still being prepared for delivery
  }
  if (o.status === "served") return 3;
  if (o.status === "ready") return 2;
  return at >= 1 ? 1 : 0;
}

export function isActiveOnlineOrder(status: string) {
  return status !== "served" && status !== "cancelled";
}

export function orderStatusMeta(o: TrackedOnlineOrder["order"]): {
  label: string;
  tone: "blue" | "green" | "amber" | "red" | "neutral";
} {
  switch (o.status) {
    case "awaiting_payment":
      return { label: "Awaiting payment", tone: "amber" };
    case "new":
      return { label: "Paid", tone: "blue" };
    case "preparing":
      return { label: "Preparing", tone: "blue" };
    case "ready":
      return {
        label: o.type === "delivery" ? "Waiting for rider" : "Ready to collect",
        tone: "green",
      };
    case "out_for_delivery":
      return { label: "On its way", tone: "blue" };
    case "served":
      return { label: o.type === "delivery" ? "Delivered" : "Collected", tone: "green" };
    case "cancelled":
      return { label: "Cancelled", tone: "red" };
    default:
      return { label: o.status, tone: "neutral" };
  }
}

export function OrderTracker({
  tracked,
  slug,
  paying,
  onPay,
  fullHref,
  compactHeading,
}: {
  tracked: TrackedOnlineOrder;
  slug: string;
  paying?: string;
  onPay?: (channel: "card" | "mobile_money") => void;
  /** Direct link to the keyed order page when this device has the order's key. */
  fullHref?: string;
  compactHeading?: boolean;
}) {
  const o = tracked.order;
  const cur = tracked.restaurant.currency;
  const f = o.fulfilment;
  const time = (iso?: string) =>
    iso ? new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";
  const awaiting = o.status === "awaiting_payment";
  const cancelled = o.status === "cancelled";
  const steps = STEPS[o.type] || STEPS.pickup;
  const at = stepIndex(o);
  const phone = tracked.branch.phone || tracked.restaurant.phone;
  const headingText = cancelled
    ? "Order cancelled"
    : awaiting
      ? "Finish paying"
      : o.status === "served"
        ? o.type === "delivery"
          ? "Delivered. Enjoy!"
          : "Collected. Enjoy!"
        : o.type === "delivery"
          ? `Arriving about ${time(f?.readyBy)}`
          : `Ready about ${time(f?.readyBy)}`;
  const mapHref = tracked.branch.location
    ? directionsUrl(tracked.branch.location)
    : tracked.branch.mapsUrl || "";

  return (
    <div className="grid gap-5">
      <div>
        <p className="label text-scan">Order {o.number}</p>
        {compactHeading ? (
          <h2 className="guest-title mt-1 !text-[26px]">{headingText}</h2>
        ) : (
          <h1 className="guest-title !text-[30px]">{headingText}</h1>
        )}
      </div>

      {awaiting ? (
        <div className="grid gap-3">
          <Alert tone="warning">
            Your order isn&apos;t paid yet, so the kitchen hasn&apos;t started. Unpaid orders are
            cancelled after 45 minutes.
          </Alert>
          {onPay ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                size="lg"
                loading={paying === "mobile_money"}
                onClick={() => onPay("mobile_money")}
              >
                Pay with mobile money
              </Button>
              <Button
                size="lg"
                variant="dark"
                loading={paying === "card"}
                onClick={() => onPay("card")}
              >
                Pay with card
              </Button>
            </div>
          ) : fullHref ? (
            <Link href={fullHref} className="u-btn u-btn-primary u-btn-lg">
              Finish paying
            </Link>
          ) : null}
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
          <p className="font-semibold">{f.address ? "Delivering to" : "Delivery"}</p>
          {f.address ? <p className="text-[15px]">{f.address}</p> : null}
          {f.landmark ? <p className="text-[14px] text-slate">{f.landmark}</p> : null}
          <p className="text-[13px] text-slate">
            From {tracked.branch.name}
            {f.distanceKm ? ` · ${km(f.distanceKm)}` : ""}
            {f.riderName && o.status === "out_for_delivery" ? ` · with ${f.riderName}` : ""}
          </p>
        </section>
      ) : (
        <section className="u-surface grid gap-1 p-5" aria-label="Pickup">
          <p className="font-semibold">Collect from {tracked.branch.name}</p>
          <p className="text-[15px]">{tracked.branch.address}</p>
          {mapHref ? (
            <a
              className="mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold text-scan hover:underline"
              href={mapHref}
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
            <li key={l.id} className="flex justify-between gap-3 text-[15px]">
              <span className="min-w-0">
                {l.qty} × {l.name}
              </span>
              <span className="money shrink-0">{money(l.lineTotal, cur)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex justify-between border-t border-[rgba(11,31,51,0.1)] pt-3 font-semibold">
          <span>Total</span>
          <span className="money">{money(o.total, cur)}</span>
        </div>
      </section>

      <div className="grid gap-2 sm:grid-cols-2">
        {tracked.receiptRef ? (
          <Link href={`/r/${tracked.receiptRef}`} className="u-btn u-btn-soft u-btn-lg">
            <IconReceipt size={18} />
            <span>Receipt</span>
          </Link>
        ) : fullHref && !awaiting ? (
          <Link href={fullHref} className="u-btn u-btn-soft u-btn-lg">
            <IconReceipt size={18} />
            <span>Full details &amp; receipt</span>
          </Link>
        ) : null}
        {phone ? (
          <a href={`tel:${phone}`} className="u-btn u-btn-white u-btn-lg">
            Call {tracked.restaurant.name}
          </a>
        ) : null}
      </div>

      {!compactHeading ? (
        <p className="text-center text-[13px] text-slate">
          Keep this page: it updates by itself.{" "}
          <Link className="font-semibold text-scan" href={`/order/${slug}`}>
            Order again
          </Link>
        </p>
      ) : null}
    </div>
  );
}
