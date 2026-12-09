"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency, useStaff } from "@/components/dash/Shell";
import { SetupCard } from "@/components/dash/SetupCard";
import { Alert, Badge, Button, EmptyState, Segmented, Skeleton, useToast } from "@/components/ui";
import { IconOrders } from "@/components/ui/icons";
import { API, money, when } from "@/lib/format";

type Order = {
  id: string;
  tableLabel: string;
  status: string;
  paymentStatus: string;
  total: number;
  createdAt: string;
  lines: { name: string; qty: number }[];
  number: string;
};

const cols = ["new", "preparing", "ready", "served"] as const;
type Col = (typeof cols)[number];
const colName: Record<Col, string> = {
  new: "New",
  preparing: "Preparing",
  ready: "Ready",
  served: "Served",
};
const colTone = { new: "blue", preparing: "amber", ready: "lime", served: "neutral" } as const;

const payTone = (s: string) => (s === "paid" ? "green" : s === "pay_later" ? "amber" : "neutral");
const payName = (s: string) =>
  s === "paid" ? "Paid" : s === "pay_later" ? "Pay at counter" : "Not paid";

export default function OrdersPage() {
  const profile = useStaff();
  const currency = useCurrency();
  const toast = useToast();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [view, setView] = useState<"board" | "list">("board");

  async function load() {
    try {
      setOrders(await staffApi<Order[]>("/api/orders"));
      setErr("");
    } catch (e) {
      setErr(errText(e));
    }
  }
  useEffect(() => {
    void load();
    const ws = new WebSocket(
      `${API.replace("http", "ws")}/api/ws?token=${localStorage.getItem("nibbl.staff.token") || ""}`
    );
    ws.onmessage = () => void load();
    const t = setInterval(() => void load(), 5000);
    return () => {
      ws.close();
      clearInterval(t);
    };
  }, []);

  const role = profile?.staff.role;
  async function run(id: string, fn: () => Promise<unknown>, done: string) {
    setBusy(id);
    try {
      await fn();
      await load();
      toast.success(done);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }
  const move = (o: Order, status: Col) =>
    run(
      o.id + status,
      () =>
        staffApi(`/api/orders/${o.id}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        }),
      `${o.tableLabel} is ${colName[status].toLowerCase()}.`
    );
  const paid = (o: Order) =>
    run(
      o.id + "paid",
      () => staffApi(`/api/orders/${o.id}/mark-paid`, { method: "POST", body: "{}" }),
      `${o.tableLabel} marked paid.`
    );

  const ticketProps = { role, view, currency, busy, move, paid };
  const open = orders?.filter((o) => o.status !== "served").length ?? 0;

  return (
    <>
      <SetupCard />
      <PageHeader
        eyebrow={
          <Badge tone="green" live className="normal-case tracking-normal">
            Live
          </Badge>
        }
        title="Orders"
        description={
          orders
            ? open
              ? `${open} open ${open === 1 ? "order" : "orders"}. New ones appear here as guests place them.`
              : "All caught up. New orders appear here as guests place them."
            : "Connecting to the kitchen board…"
        }
        actions={
          <Segmented
            label="Layout"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: "board", label: "Board" },
              { value: "list", label: "List" },
            ]}
            className="w-full sm:w-[200px]"
          />
        }
      />
      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}

      {orders === null ? (
        <div className="dash-board">
          {cols.map((c) => (
            <div key={c} className="dash-col">
              <Skeleton className="mx-2 mb-4 mt-2 h-5 w-24" />
              <Skeleton className="h-40 rounded-[20px]" />
            </div>
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState icon={<IconOrders size={26} />} title="No orders yet">
          When a guest scans a table card and orders, it lands here for the kitchen and the floor.
        </EmptyState>
      ) : view === "board" ? (
        <div className="dash-board">
          {cols.map((status) => {
            const list = orders.filter((o) => o.status === status);
            return (
              <section key={status} className="dash-col" aria-labelledby={`col-${status}`}>
                <div className="dash-col-head">
                  <h2 id={`col-${status}`} className="text-[15px] font-semibold">
                    {colName[status]}
                  </h2>
                  <Badge tone={colTone[status]}>{list.length}</Badge>
                </div>
                <div className="grid gap-3">
                  {list.length ? (
                    list.map((o) => <Ticket key={o.id} o={o} {...ticketProps} />)
                  ) : (
                    <p className="rounded-[20px] border-2 border-dashed border-[rgba(11,31,51,0.08)] px-4 py-8 text-center text-sm text-slate">
                      Nothing {colName[status].toLowerCase()}
                    </p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <ul className="u-surface dash-list" aria-label="Orders">
          {orders.map((o) => (
            <OrderRow key={o.id} o={o} {...ticketProps} />
          ))}
        </ul>
      )}
    </>
  );
}

type TicketProps = {
  o: Order;
  role?: string;
  view: "board" | "list";
  currency: string;
  busy: string;
  move: (o: Order, status: Col) => void;
  paid: (o: Order) => void;
};

function nextStep(o: Order, role?: string): Col | null {
  if (o.status === "new" && role !== "waiter") return "preparing";
  if (o.status === "preparing" && role !== "waiter") return "ready";
  if (o.status === "ready" && role !== "kitchen") return "served";
  return null;
}

const stepLabel = (c: Col) => (c === "preparing" ? "Start" : c === "ready" ? "Ready" : "Served");

function Actions({
  o,
  role,
  busy,
  move,
  paid,
  className = "",
}: Omit<TicketProps, "view" | "currency"> & { className?: string }) {
  const next = nextStep(o, role);
  const canPay = o.paymentStatus !== "paid" && role !== "kitchen";
  if (!next && !canPay) return null;
  return (
    <div className={`grid grid-cols-2 gap-2 ${className}`}>
      {next ? (
        <Button
          size="sm"
          variant={next === "served" ? "dark" : "primary"}
          loading={busy === o.id + next}
          onClick={() => move(o, next)}
          className={canPay ? "" : "col-span-2"}
        >
          {stepLabel(next)}
        </Button>
      ) : null}
      {canPay ? (
        <Button
          size="sm"
          variant="soft"
          loading={busy === o.id + "paid"}
          onClick={() => paid(o)}
          className={next ? "" : "col-span-2"}
        >
          Mark paid
        </Button>
      ) : null}
    </div>
  );
}

/** One order as a list row: table, time and items, then status, total and actions. */
function OrderRow({ o, role, currency, busy, move, paid }: TicketProps) {
  const items = o.lines.map((l) => `${l.qty}× ${l.name}`).join(", ");
  return (
    <li className="dash-row flex-wrap sm:flex-nowrap">
      <div className="min-w-0 flex-1 basis-[calc(100%-120px)] sm:basis-auto">
        <div className="flex min-w-0 items-baseline gap-2">
          <p className="truncate font-heading text-base font-bold tracking-tight">{o.tableLabel}</p>
          <p className="shrink-0 text-[13px] text-slate">{when(o.createdAt)}</p>
        </div>
        <p className="mt-0.5 truncate text-sm text-slate" title={items}>
          {items}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5 sm:order-last sm:w-[110px]">
        <span className="money text-sm font-semibold">{money(o.total, currency)}</span>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
        <Badge tone={colTone[o.status as Col]}>{colName[o.status as Col]}</Badge>
        <Badge tone={payTone(o.paymentStatus)} dot>
          {payName(o.paymentStatus)}
        </Badge>
        <Actions
          o={o}
          role={role}
          busy={busy}
          move={move}
          paid={paid}
          className="ml-auto w-full sm:w-[220px]"
        />
      </div>
    </li>
  );
}

function Ticket({ o, role, view, currency, busy, move, paid }: TicketProps) {
  return (
    <article className="dash-ticket">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-heading text-lg font-bold leading-6 tracking-tight">
            {o.tableLabel}
          </p>
          <p className="mt-0.5 text-[13px] text-slate">{when(o.createdAt)}</p>
        </div>
        <span className="money shrink-0 text-sm font-semibold">{money(o.total, currency)}</span>
      </div>
      <ul className="mt-3 grid gap-1 text-[15px] leading-[22px]">
        {o.lines.map((l, i) => (
          <li key={i} className="flex gap-2">
            <span className="w-6 shrink-0 font-mono text-[13px] leading-[22px] text-slate">
              {l.qty}×
            </span>
            <span className="min-w-0 break-words">{l.name}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge tone={payTone(o.paymentStatus)} dot>
          {payName(o.paymentStatus)}
        </Badge>
        {view === "list" ? (
          <Badge tone={colTone[o.status as Col]}>{colName[o.status as Col]}</Badge>
        ) : null}
      </div>
      <Actions o={o} role={role} busy={busy} move={move} paid={paid} className="mt-4" />
    </article>
  );
}
