"use client";

import { useEffect } from "react";
import { Badge, Button, Portal } from "@/components/ui";
import {
  IconChevron,
  IconClock,
  IconImage,
  IconPrinter,
  IconReceipt,
  IconSend,
  IconX,
} from "@/components/ui/icons";
import { money, when } from "@/lib/format";

export type OrderModifier = {
  groupId?: string;
  group?: string;
  optionId?: string;
  name: string;
  price?: number;
};

export type OrderLine = {
  id?: string;
  itemId?: string;
  name: string;
  photoUrl?: string;
  qty: number;
  unitPrice?: number;
  lineTotal?: number;
  modifiers?: OrderModifier[];
  notes?: string;
  done?: boolean;
};

export type OrderSplit = {
  id: string;
  label: string;
  amount: number;
  status: string;
};

export type Order = {
  id: string;
  number: string;
  tableLabel: string;
  /** dine_in (or missing), pickup or delivery. */
  type?: string;
  fulfilment?: {
    readyBy?: string;
    scheduledFor?: string;
    address?: string;
    riderName?: string;
  };
  guestName?: string;
  guestPhone?: string;
  status: string;
  paymentStatus: string;
  subtotal?: number;
  discount?: number;
  couponCode?: string;
  couponLabel?: string;
  serviceCharge?: number;
  tax?: number;
  total: number;
  createdAt: string;
  acceptedAt?: string;
  kitchenPrintedAt?: string;
  kitchenPrintCount?: number;
  updatedAt?: string;
  lines: OrderLine[];
  splits?: OrderSplit[];
};

export const COLS = ["new", "preparing", "ready", "served"] as const;
export type Col = (typeof COLS)[number];

export const COL_NAME: Record<Col, string> = {
  new: "New",
  preparing: "Preparing",
  ready: "Ready",
  served: "Served",
};

export const COL_TONE = {
  new: "blue",
  preparing: "amber",
  ready: "lime",
  served: "neutral",
} as const;

export const payTone = (s: string) =>
  s === "paid" ? "green" : s === "pay_later" ? "amber" : "neutral";
export const payName = (s: string) =>
  s === "paid" ? "Paid" : s === "pay_later" ? "Pay at counter" : "Not paid";

export function nextStep(o: Order, can: (perm: string) => boolean): Col | null {
  if (o.status === "new" && can("orders.prepare")) return "preparing";
  if (o.status === "preparing" && can("orders.prepare")) return "ready";
  // Deliveries are finished by the rider, from Deliveries.
  if (o.status === "ready" && o.type !== "delivery" && can("orders.serve")) return "served";
  return null;
}

export const stepLabel = (c: Col, o?: Order) =>
  c === "preparing"
    ? "Start"
    : c === "ready"
      ? "Ready"
      : o?.type === "pickup"
        ? "Collected"
        : "Served";

/** Which board column an order sits in: on-its-way deliveries stay in Ready. */
export const colOf = (o: Order): Col | null =>
  o.status === "out_for_delivery"
    ? "ready"
    : (COLS as readonly string[]).includes(o.status)
      ? (o.status as Col)
      : null;

const clock = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";

export function elapsedWait(createdAt: string, nowMs: number) {
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return { label: "", minutes: 0, warn: false };
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60000));
  let label = "Now";
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    label = m ? `${h}h ${m}m` : `${h}h`;
  } else if (mins >= 1) {
    label = `${mins}m`;
  }
  return { label, minutes: mins, warn: mins >= 15 };
}

export type LightboxPhoto = {
  url: string;
  title: string;
  caption?: string;
};

export type OrderCardProps = {
  o: Order;
  expanded: boolean;
  onToggle: () => void;
  nowMs: number;
  currency: string;
  busy: string;
  can: (perm: string) => boolean;
  move: (o: Order, status: Col) => void;
  paid: (o: Order) => void;
  cancel: (o: Order) => void;
  onZoomPhoto: (photo: LightboxPhoto) => void;
  onPrintTicket?: (o: Order) => void;
  onPrintReceipt?: (o: Order) => void;
  onMoMoPrompt?: (o: Order) => void;
};

function Actions({
  o,
  can,
  busy,
  move,
  paid,
  onMoMoPrompt,
  className = "",
}: Pick<OrderCardProps, "o" | "can" | "busy" | "move" | "paid" | "onMoMoPrompt"> & {
  className?: string;
}) {
  const next = nextStep(o, can);
  const canPay = o.paymentStatus !== "paid" && can("orders.payment");
  if (!next && !canPay) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {next ? (
        <Button
          size="sm"
          variant={next === "served" ? "dark" : "primary"}
          loading={busy === o.id + next}
          onClick={() => move(o, next)}
          className="min-w-[82px] flex-1 !px-3 !text-[13px]"
        >
          {stepLabel(next, o)}
        </Button>
      ) : null}
      {canPay && onMoMoPrompt ? (
        <Button
          size="sm"
          variant="lime"
          leading={<IconSend size={13} />}
          onClick={() => onMoMoPrompt(o)}
          className="min-w-[96px] flex-1 !px-2.5 !text-[12.5px]"
        >
          MoMo
        </Button>
      ) : null}
      {canPay ? (
        <Button
          size="sm"
          variant="soft"
          loading={busy === o.id + "paid"}
          onClick={() => paid(o)}
          className="min-w-[90px] flex-1 !px-2.5 !text-[12.5px]"
        >
          Cash paid
        </Button>
      ) : null}
    </div>
  );
}

function ExpandedDetails({
  o,
  currency,
  busy,
  can,
  cancel,
  onZoomPhoto,
  onPrintTicket,
  onPrintReceipt,
}: Pick<
  OrderCardProps,
  "o" | "currency" | "busy" | "can" | "cancel" | "onZoomPhoto" | "onPrintTicket" | "onPrintReceipt"
>) {
  const subtotal =
    o.subtotal ?? o.lines.reduce((sum, l) => sum + (l.lineTotal ?? (l.unitPrice || 0) * l.qty), 0);
  const canCancel = can("orders.cancel") && o.paymentStatus !== "paid" && o.status !== "served";

  return (
    <div className="mt-3.5 grid min-w-0 gap-3 border-t border-[rgba(11,31,51,0.07)] pt-3.5">
      {/* Meta strip */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-slate">
        {o.number ? (
          <span className="font-mono font-semibold text-midnight">{o.number}</span>
        ) : null}
        {o.guestName ? <span className="truncate">Guest: {o.guestName}</span> : null}
        <span>Placed {when(o.createdAt)}</span>
        {o.updatedAt && o.updatedAt !== o.createdAt ? (
          <span>Updated {when(o.updatedAt)}</span>
        ) : null}
      </div>

      {/* Full line-item list with tappable photos, modifiers, and notes */}
      <ul className="grid min-w-0 gap-2">
        {o.lines.map((l, i) => {
          const mods = (l.modifiers || []).filter((m) => m.name);
          const lineAmt = l.lineTotal ?? (l.unitPrice || 0) * l.qty;
          const caption = [
            mods.map((m) => (m.group ? `${m.group}: ${m.name}` : m.name)).join(" · "),
            l.notes ? `Note: ${l.notes}` : "",
          ]
            .filter(Boolean)
            .join(" — ");

          return (
            <li
              key={l.id || `${l.name}-${i}`}
              className="flex min-w-0 items-start gap-2.5 rounded-[14px] bg-[#f6f8fb] p-2.5"
            >
              {l.photoUrl ? (
                <button
                  type="button"
                  className="ord-thumb-lg !h-11 !w-11 !rounded-[11px]"
                  aria-label={`Zoom photo of ${l.name}`}
                  onClick={() =>
                    onZoomPhoto({
                      url: l.photoUrl!,
                      title: `${l.qty}× ${l.name}`,
                      caption: caption || undefined,
                    })
                  }
                >
                  <img
                    src={l.photoUrl}
                    alt={l.name}
                    width={44}
                    height={44}
                    loading="lazy"
                    decoding="async"
                  />
                </button>
              ) : (
                <div className="ord-thumb-lg !h-11 !w-11 !rounded-[11px]" aria-hidden="true">
                  <IconImage size={16} />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-[13.5px] font-semibold leading-snug text-midnight">
                    <span className="mr-1 font-mono text-[12px] text-scan">{l.qty}×</span>
                    {l.name}
                  </p>
                  {lineAmt > 0 ? (
                    <span className="money shrink-0 text-[12.5px] font-semibold text-midnight">
                      {money(lineAmt, currency)}
                    </span>
                  ) : null}
                </div>

                {l.unitPrice ? (
                  <p className="mt-0.5 font-mono text-[11px] text-slate">
                    {money(l.unitPrice, currency)} each
                  </p>
                ) : null}

                {mods.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {mods.map((m, mi) => (
                      <span
                        key={`${m.optionId || m.name}-${mi}`}
                        className="inline-flex max-w-full items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-midnight shadow-[0_1px_2px_rgba(11,31,51,0.06)]"
                      >
                        <span className="truncate">
                          {m.group ? `${m.group}: ${m.name}` : m.name}
                        </span>
                        {m.price ? (
                          <span className="shrink-0 font-mono text-[10px] text-slate">
                            +{money(m.price, currency)}
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                ) : null}

                {l.notes ? (
                  <p className="mt-1.5 break-words rounded-[10px] bg-[#fff6e6] px-2.5 py-1 text-[12px] font-medium text-[#7a4300]">
                    Note: {l.notes}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      {/* Bill summary */}
      <div className="grid gap-1 rounded-[16px] bg-[#f6f8fb] px-3.5 py-3 text-[13px]">
        <div className="flex justify-between text-slate">
          <span>Subtotal</span>
          <span className="money">{money(subtotal, currency)}</span>
        </div>
        {o.discount && o.discount > 0 ? (
          <div className="flex justify-between font-medium text-scan">
            <span>
              Discount
              {o.couponCode ? ` (${o.couponCode})` : o.couponLabel ? ` · ${o.couponLabel}` : ""}
            </span>
            <span className="money">−{money(o.discount, currency)}</span>
          </div>
        ) : null}
        {o.serviceCharge && o.serviceCharge > 0 ? (
          <div className="flex justify-between text-slate">
            <span>Service charge</span>
            <span className="money">{money(o.serviceCharge, currency)}</span>
          </div>
        ) : null}
        {o.tax && o.tax > 0 ? (
          <div className="flex justify-between text-slate">
            <span>Tax</span>
            <span className="money">{money(o.tax, currency)}</span>
          </div>
        ) : null}
        <div className="mt-1 flex justify-between border-t border-[rgba(11,31,51,0.08)] pt-1.5 font-heading text-[15px] font-bold text-midnight">
          <span>Total</span>
          <span className="money">{money(o.total, currency)}</span>
        </div>
      </div>

      {/* Split bill status */}
      {o.splits && o.splits.length > 0 ? (
        <div className="grid gap-1.5 rounded-[16px] border border-[rgba(11,31,51,0.07)] px-3.5 py-2.5 text-[12px]">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-slate">
            Split bill ({o.splits.length} ways)
          </p>
          {o.splits.map((sp) => (
            <div key={sp.id} className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-midnight">{sp.label}</span>
              <div className="flex shrink-0 items-center gap-2">
                <span className="money text-slate">{money(sp.amount, currency)}</span>
                <Badge tone={sp.status === "paid" ? "green" : "neutral"} dot>
                  {sp.status === "paid" ? "Paid" : "Pending"}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {onPrintTicket ? (
          <Button
            type="button"
            size="sm"
            variant="soft"
            leading={<IconPrinter size={13} />}
            loading={busy === o.id + "print"}
            onClick={() => onPrintTicket(o)}
            className="!h-8 !px-2.5 !text-[12px]"
          >
            {(o.kitchenPrintCount ?? 0) > 0 ? "Reprint ticket" : "80mm ticket"}
          </Button>
        ) : null}
        {onPrintReceipt ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            leading={<IconReceipt size={13} />}
            loading={busy === o.id + "receipt"}
            onClick={() => onPrintReceipt(o)}
            className="!h-8 !px-2.5 !text-[12px]"
          >
            Receipt
          </Button>
        ) : null}
        {canCancel ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto !h-8 !px-2.5 !text-[12px] !text-[#b91c1c] hover:!bg-[#fee2e2]/60"
            loading={busy === o.id + "cancel"}
            onClick={() => cancel(o)}
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function OrderCard(props: OrderCardProps) {
  const {
    o,
    expanded,
    onToggle,
    nowMs,
    currency,
    busy,
    can,
    move,
    paid,
    cancel,
    onZoomPhoto,
    onPrintTicket,
    onPrintReceipt,
    onMoMoPrompt,
  } = props;
  const showTimer = o.status === "new" || o.status === "preparing";
  const wait = elapsedWait(o.createdAt, nowMs);
  const totalItems = o.lines.reduce((n, l) => n + l.qty, 0);
  const previewLines = o.lines.slice(0, 3);
  const extraCount = Math.max(0, o.lines.length - previewLines.length);

  return (
    <article className="ord-ticket" data-open={expanded || undefined}>
      {/* Clickable header toggles full details */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full min-w-0 items-start justify-between gap-2 text-left"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate font-heading text-[16.5px] font-bold leading-5 tracking-tight text-midnight">
            {o.tableLabel}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-slate">
            {showTimer && wait.label ? (
              <span className="ord-timer" data-warn={wait.warn || undefined}>
                <IconClock size={10} />
                {wait.label}
              </span>
            ) : null}
            {o.number ? <span className="truncate font-mono">{o.number}</span> : null}
            <span className="whitespace-nowrap">{when(o.createdAt)}</span>
          </div>
          {o.type === "pickup" || o.type === "delivery" ? (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {o.guestName ? (
                <span className="truncate text-[12px] font-semibold">{o.guestName}</span>
              ) : null}
              {o.fulfilment?.scheduledFor ? (
                <Badge tone="blue">For {clock(o.fulfilment.scheduledFor)}</Badge>
              ) : null}
              {o.status === "out_for_delivery" ? (
                <Badge tone="lime">
                  On its way{o.fulfilment?.riderName ? ` · ${o.fulfilment.riderName}` : ""}
                </Badge>
              ) : o.type === "delivery" && o.status === "ready" ? (
                <Badge tone="amber">Waiting for rider</Badge>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="money whitespace-nowrap text-[13.5px] font-semibold text-midnight">
            {money(o.total, currency)}
          </span>
          <span className="ord-chev" aria-hidden="true">
            <IconChevron size={14} />
          </span>
        </div>
      </button>

      {/* Compact item list with dish photos (shown when collapsed) */}
      {!expanded ? (
        <div
          role="button"
          tabIndex={0}
          onClick={onToggle}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onToggle();
            }
          }}
          className="mt-3 grid min-w-0 cursor-pointer gap-2"
        >
          {previewLines.map((l, i) => {
            const modSummary = (l.modifiers || [])
              .map((m) => m.name)
              .filter(Boolean)
              .join(", ");
            return (
              <div key={l.id || `${l.name}-${i}`} className="flex min-w-0 items-center gap-2.5">
                <div className="ord-thumb">
                  {l.photoUrl ? (
                    <img
                      src={l.photoUrl}
                      alt=""
                      width={38}
                      height={38}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <IconImage size={15} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium leading-tight text-midnight">
                    <span className="mr-1 font-mono text-[12px] font-semibold text-slate">
                      {l.qty}×
                    </span>
                    {l.name}
                  </p>
                  {modSummary || l.notes ? (
                    <p className="mt-0.5 truncate text-[12px] text-slate">
                      {[modSummary, l.notes ? `“${l.notes}”` : ""].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}
                </div>
              </div>
            );
          })}

          {extraCount > 0 ? (
            <div className="flex items-center gap-2 pt-0.5">
              <div className="ord-thumb-stack">
                {o.lines.slice(3, 6).map((l, i) => (
                  <span key={l.id || i} className="ord-thumb-mini">
                    {l.photoUrl ? (
                      <img src={l.photoUrl} alt="" width={28} height={28} loading="lazy" />
                    ) : (
                      <IconImage size={12} />
                    )}
                  </span>
                ))}
              </div>
              <span className="text-[12px] font-semibold text-scan">
                +{extraCount} more {extraCount === 1 ? "dish" : "dishes"} · View details
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Smoothly animated full details */}
      <div className="ord-details-wrap" data-open={expanded || undefined}>
        <div className="ord-details-inner">
          <ExpandedDetails
            o={o}
            currency={currency}
            busy={busy}
            can={can}
            cancel={cancel}
            onZoomPhoto={onZoomPhoto}
            onPrintTicket={onPrintTicket}
            onPrintReceipt={onPrintReceipt}
          />
        </div>
      </div>

      {/* Footer status & actions */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <Badge tone={payTone(o.paymentStatus)} dot>
          {payName(o.paymentStatus)}
        </Badge>
        <span className="font-mono text-[11px] text-slate">
          {totalItems} {totalItems === 1 ? "item" : "items"}
        </span>
      </div>

      <Actions
        o={o}
        can={can}
        busy={busy}
        move={move}
        paid={paid}
        onMoMoPrompt={onMoMoPrompt}
        className="mt-3"
      />
    </article>
  );
}

/** Expandable list-mode row with dish photo stack and full details reveal. */
export function OrderListRow(props: OrderCardProps) {
  const {
    o,
    expanded,
    onToggle,
    nowMs,
    currency,
    busy,
    can,
    move,
    paid,
    cancel,
    onZoomPhoto,
    onPrintTicket,
    onPrintReceipt,
    onMoMoPrompt,
  } = props;
  const itemsText = o.lines.map((l) => `${l.qty}× ${l.name}`).join(", ");
  const showTimer = o.status === "new" || o.status === "preparing";
  const wait = elapsedWait(o.createdAt, nowMs);

  return (
    <li className="ord-list-row px-4 py-3.5 sm:px-5" data-open={expanded || undefined}>
      <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <div className="ord-thumb-stack shrink-0">
            {o.lines.slice(0, 3).map((l, i) => (
              <span key={l.id || i} className="ord-thumb-mini !h-9 !w-9 !rounded-[11px]">
                {l.photoUrl ? (
                  <img src={l.photoUrl} alt="" width={36} height={36} loading="lazy" />
                ) : (
                  <IconImage size={14} />
                )}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate font-heading text-base font-bold tracking-tight text-midnight">
                {o.tableLabel}
              </p>
              {o.number ? <span className="font-mono text-xs text-slate">{o.number}</span> : null}
              {showTimer && wait.label ? (
                <span className="ord-timer" data-warn={wait.warn || undefined}>
                  <IconClock size={11} />
                  {wait.label}
                </span>
              ) : null}
              <span className="text-[12px] text-slate">{when(o.createdAt)}</span>
            </div>
            <p className="mt-0.5 truncate text-sm text-slate" title={itemsText}>
              {itemsText}
            </p>
          </div>
          <span className="ord-chev" aria-hidden="true">
            <IconChevron size={15} />
          </span>
        </button>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
          <Badge tone={COL_TONE[o.status as Col]}>{COL_NAME[o.status as Col]}</Badge>
          <Badge tone={payTone(o.paymentStatus)} dot>
            {payName(o.paymentStatus)}
          </Badge>
          <span className="money ml-auto text-sm font-semibold sm:ml-1">
            {money(o.total, currency)}
          </span>
          <Actions
            o={o}
            can={can}
            busy={busy}
            move={move}
            paid={paid}
            onMoMoPrompt={onMoMoPrompt}
            className="w-full sm:w-[270px]"
          />
        </div>
      </div>

      <div className="ord-details-wrap" data-open={expanded || undefined}>
        <div className="ord-details-inner">
          <ExpandedDetails
            o={o}
            currency={currency}
            busy={busy}
            can={can}
            cancel={cancel}
            onZoomPhoto={onZoomPhoto}
            onPrintTicket={onPrintTicket}
            onPrintReceipt={onPrintReceipt}
          />
        </div>
      </div>
    </li>
  );
}

/** Full-size dish photo lightbox for kitchen & floor staff. */
export function DishPhotoLightbox({
  photo,
  onClose,
}: {
  photo: LightboxPhoto | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!photo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [photo, onClose]);

  if (!photo) return null;

  return (
    <Portal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={photo.title}
        className="ord-lightbox"
        onClick={onClose}
      >
        <div className="ord-lightbox-card" onClick={(e) => e.stopPropagation()}>
          <div className="relative aspect-[4/3] w-full bg-[#071524]">
            <img src={photo.url} alt={photo.title} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close photo preview"
              className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75"
            >
              <IconX size={18} />
            </button>
          </div>
          <div className="px-5 py-4">
            <p className="font-heading text-lg font-bold tracking-tight">{photo.title}</p>
            {photo.caption ? <p className="mt-1 text-sm text-white/75">{photo.caption}</p> : null}
          </div>
        </div>
      </div>
    </Portal>
  );
}
