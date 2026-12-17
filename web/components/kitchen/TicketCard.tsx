"use client";

import { Badge, Button } from "@/components/ui";
import { IconCheck, IconPrinter, IconReceipt, IconUndo } from "@/components/ui/icons";

export type KitchenOrderLine = {
  id: string;
  itemId?: string;
  name: string;
  qty: number;
  unitPrice?: number;
  lineTotal?: number;
  modifiers?: { group?: string; name: string; price?: number }[];
  notes?: string;
  done?: boolean;
};

export type KitchenOrder = {
  id: string;
  number: string;
  tableLabel: string;
  guestName?: string;
  /** dine_in (or missing), pickup or delivery. */
  type?: string;
  fulfilment?: { scheduledFor?: string; readyBy?: string };
  status: string;
  paymentStatus: string;
  total: number;
  createdAt: string;
  acceptedAt?: string;
  readyAt?: string;
  kitchenPrintedAt?: string;
  kitchenPrintCount?: number;
  updatedAt?: string;
  lines: KitchenOrderLine[];
};

export function formatPrepClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function ticketElapsedSeconds(order: KitchenOrder, nowMs: number): number {
  const anchor =
    order.status === "preparing" && order.acceptedAt ? order.acceptedAt : order.createdAt;
  const ts = Date.parse(anchor);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 1000));
}

export function ticketUrgency(
  order: KitchenOrder,
  nowMs: number,
  warnMin: number,
  lateMin: number
): "normal" | "warn" | "late" {
  if (order.status === "ready" || order.status === "served") return "normal";
  const mins = ticketElapsedSeconds(order, nowMs) / 60;
  if (mins >= lateMin) return "late";
  if (mins >= warnMin) return "warn";
  return "normal";
}

type Props = {
  order: KitchenOrder;
  nowMs: number;
  warnMin: number;
  lateMin: number;
  autoPrintOnAccept: boolean;
  canPrepare: boolean;
  canServe: boolean;
  busyKey: string;
  onToggleLine: (order: KitchenOrder, line: KitchenOrderLine) => void;
  onAccept: (order: KitchenOrder) => void;
  onMarkReady: (order: KitchenOrder) => void;
  onMarkServed: (order: KitchenOrder) => void;
  onRecall: (order: KitchenOrder) => void;
  onPrintTicket: (order: KitchenOrder) => void;
  onPrintReceipt: (order: KitchenOrder) => void;
};

export function TicketCard({
  order,
  nowMs,
  warnMin,
  lateMin,
  autoPrintOnAccept,
  canPrepare,
  canServe,
  busyKey,
  onToggleLine,
  onAccept,
  onMarkReady,
  onMarkServed,
  onRecall,
  onPrintTicket,
  onPrintReceipt,
}: Props) {
  const elapsedSec = ticketElapsedSeconds(order, nowMs);
  const urgency = ticketUrgency(order, nowMs, warnMin, lateMin);
  const lateOverMin = Math.max(0, Math.floor(elapsedSec / 60 - lateMin));

  const totalLines = order.lines.length;
  const doneLines = order.lines.filter((l) => l.done).length;
  const allDone = totalLines > 0 && doneLines === totalLines;
  const progressPct = totalLines > 0 ? Math.round((doneLines / totalLines) * 100) : 0;

  const isNew = order.status === "new";
  const isPreparing = order.status === "preparing";
  const isReady = order.status === "ready";
  const printedCount = order.kitchenPrintCount ?? 0;

  return (
    <article
      className="kds-ticket"
      data-status={order.status}
      data-urgency={urgency}
      aria-label={`${order.tableLabel} ${order.number}`}
    >
      <header className="kds-ticket-head">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate font-heading text-[24px] font-bold leading-none tracking-tight">
              {order.tableLabel}
            </h2>
            {urgency === "late" ? (
              <Badge tone="dark" className="!bg-white !text-[#dc2626]">
                LATE {lateOverMin > 0 ? `+${lateOverMin}m` : ""}
              </Badge>
            ) : urgency === "warn" ? (
              <Badge tone="dark">Due soon</Badge>
            ) : isNew ? (
              <Badge tone="lime">New</Badge>
            ) : isReady ? (
              <Badge tone="dark">Ready</Badge>
            ) : (
              <Badge tone="lime">Preparing</Badge>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium opacity-85">
            <span className="font-mono font-semibold">{order.number}</span>
            {order.guestName ? <span>· {order.guestName}</span> : null}
            {order.type === "pickup" || order.type === "delivery" ? (
              <span className="font-semibold">
                · {order.fulfilment?.scheduledFor ? "For" : "Due"}{" "}
                {new Date(
                  order.fulfilment?.scheduledFor || order.fulfilment?.readyBy || order.createdAt
                ).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
              </span>
            ) : null}
            {printedCount > 0 ? (
              <span className="font-semibold">
                · Printed{printedCount > 1 ? ` ${printedCount}×` : ""}
              </span>
            ) : null}
          </div>
        </div>
        <div className="kds-timer" aria-label={`Prep timer ${formatPrepClock(elapsedSec)}`}>
          {formatPrepClock(elapsedSec)}
        </div>
      </header>

      {/* Progress & payment strip */}
      <div className="flex items-center gap-3 border-b border-[rgba(11,31,51,0.08)] bg-[#f6f8fb] px-4 py-2.5 text-[12px] font-semibold text-slate">
        <span className="font-mono text-midnight">
          {doneLines}/{totalLines} done
        </span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-[rgba(11,31,51,0.1)]">
          <div
            className="h-full rounded-full transition-all duration-200"
            style={{
              width: `${progressPct}%`,
              background: allDone ? "#0b1f33" : "#2e5bff",
            }}
          />
        </div>
        <Badge tone={order.paymentStatus === "paid" ? "green" : "amber"} dot>
          {order.paymentStatus === "paid" ? "Paid" : "Counter"}
        </Badge>
      </div>

      {/* Line items with persistent touch checkboxes */}
      <div className="flex-1">
        {order.lines.map((line, idx) => {
          const mods = (line.modifiers || []).filter((m) => m.name);
          const lineBusy = busyKey === `line:${order.id}:${line.id}`;
          return (
            <button
              key={line.id || `${line.name}-${idx}`}
              type="button"
              role="checkbox"
              aria-checked={Boolean(line.done)}
              disabled={!canPrepare || lineBusy || isReady}
              onClick={() => onToggleLine(order, line)}
              className="kds-line"
              data-done={line.done ? "true" : "false"}
            >
              <span className="kds-checkbox" aria-hidden="true">
                {line.done ? <IconCheck size={19} strokeWidth={3} /> : null}
              </span>
              <span className="kds-qty">{line.qty}×</span>
              <div className="min-w-0 flex-1">
                <p
                  className={`font-heading text-[17px] font-bold leading-snug text-midnight ${
                    line.done ? "line-through decoration-2" : ""
                  }`}
                >
                  {line.name}
                </p>
                {mods.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {mods.map((m, mi) => (
                      <Badge key={`${m.name}-${mi}`} tone="blue">
                        + {m.group ? `${m.group}: ${m.name}` : m.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}
                {line.notes?.trim() ? (
                  <div className="kds-note">NOTE: {line.notes.trim()}</div>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>

      {/* Actions footer using Nibbl Button components */}
      <footer className="grid gap-2.5 border-t border-[rgba(11,31,51,0.08)] bg-[#f6f8fb] p-4">
        {isNew && canPrepare ? (
          <Button
            size="lg"
            variant="primary"
            block
            leading={autoPrintOnAccept ? <IconPrinter size={18} /> : undefined}
            loading={busyKey === `status:${order.id}`}
            loadingText="Accepting…"
            onClick={() => onAccept(order)}
          >
            {autoPrintOnAccept ? "Accept & Print 80mm" : "Accept order"}
          </Button>
        ) : null}

        {isPreparing && canPrepare ? (
          <Button
            size="lg"
            variant={allDone ? "lime" : "dark"}
            block
            leading={<IconCheck size={19} strokeWidth={2.6} />}
            loading={busyKey === `status:${order.id}`}
            loadingText="Updating…"
            onClick={() => onMarkReady(order)}
          >
            {allDone ? "All done · Mark ready" : "Mark ready"}
          </Button>
        ) : null}

        {isReady && canServe ? (
          <Button
            size="lg"
            variant="dark"
            block
            loading={busyKey === `status:${order.id}`}
            loadingText="Updating…"
            onClick={() => onMarkServed(order)}
          >
            Bump · Served
          </Button>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="white"
            className="flex-1"
            leading={<IconPrinter size={15} />}
            loading={busyKey === `print:${order.id}`}
            onClick={() => onPrintTicket(order)}
          >
            {printedCount > 0 ? "Reprint 80mm" : "Print 80mm"}
          </Button>
          <Button
            size="sm"
            variant="soft"
            leading={<IconReceipt size={15} />}
            loading={busyKey === `receipt:${order.id}`}
            onClick={() => onPrintReceipt(order)}
            title="Print 80mm guest receipt"
          >
            Receipt
          </Button>
          {(isPreparing || isReady) && canPrepare ? (
            <Button
              size="sm"
              variant="ghost"
              leading={<IconUndo size={15} />}
              loading={busyKey === `recall:${order.id}`}
              onClick={() => onRecall(order)}
              title={isReady ? "Recall back to Preparing" : "Move back to New"}
            >
              Recall
            </Button>
          ) : null}
        </div>
      </footer>
    </article>
  );
}
