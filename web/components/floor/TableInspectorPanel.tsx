"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import { Badge, Button, Field, Select, Switch, useToast } from "@/components/ui";
import {
  IconBell,
  IconCheck,
  IconExternal,
  IconImage,
  IconPlus,
  IconPrinter,
  IconReceipt,
  IconSend,
  IconTables,
} from "@/components/ui/icons";
import { money, when } from "@/lib/format";
import { loadKitchenPrefs } from "@/lib/kitchenPrefs";
import { useAccess } from "@/lib/rbac";
import { printGuestReceipt, printKitchenTicket, type ThermalReceipt } from "@/lib/thermalPrint";
import { MoMoPromptSheet, type MoMoTargetOrder } from "./MoMoPromptSheet";
import { CALL_REASON_LABEL, FLOOR_STATE_META, type FloorOrder, type FloorTable } from "./types";

type Props = {
  table: FloorTable | null;
  allTables: FloorTable[];
  currency: string;
  restaurantName?: string;
  compact?: boolean;
  onRefresh: () => Promise<void>;
  onMerged?: () => void;
  onNewOrderForTable: (tableId: string) => void;
};

export function TableInspectorPanel({
  table,
  allTables,
  currency,
  restaurantName,
  compact = false,
  onRefresh,
  onMerged,
  onNewOrderForTable,
}: Props) {
  const toast = useToast();
  const { can } = useAccess();
  const [busy, setBusy] = useState("");

  const [movingOrderId, setMovingOrderId] = useState("");
  const [moveTargetId, setMoveTargetId] = useState("");

  const [merging, setMerging] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [combineBills, setCombineBills] = useState(true);
  const [momoOrder, setMomoOrder] = useState<MoMoTargetOrder | null>(null);

  useEffect(() => {
    setMovingOrderId("");
    setMoveTargetId("");
    setMerging(false);
    setMergeTargetId("");
    setCombineBills(true);
  }, [table?.table.id]);

  if (!table) {
    return (
      <aside className="fl-inspector">
        <div className="fl-inspector-head">
          <p className="label text-lime">Table inspector</p>
          <h2 className="mt-1 font-heading text-[22px] font-bold tracking-tight">Select a table</h2>
          <p className="mt-1 text-[13.5px] text-white/70">
            Click any table on the floor map to inspect its live check, answer waiter calls, move or
            merge orders, or ring in dishes.
          </p>
        </div>
        <div className="grid place-items-center gap-3 px-6 py-12 text-center text-slate">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#f6f8fb] text-midnight">
            <IconTables size={22} />
          </span>
          <p className="text-[14px]">No table selected yet.</p>
        </div>
      </aside>
    );
  }

  const meta = FLOOR_STATE_META[table.state];
  const otherTables = allTables.filter((t) => t.table.id !== table.table.id);
  const canMoveOrMerge = can("orders.serve") || can("tables.update");
  const canCreatePos = can("orders.serve") || can("orders.prepare") || can("orders.payment");

  async function callAction(callId: string, action: "ack" | "done") {
    setBusy(`call:${callId}:${action}`);
    try {
      await staffApi(`/api/calls/${callId}/${action}`, { method: "POST", body: "{}" });
      await onRefresh();
      toast.success(action === "ack" ? "Call acknowledged." : "Call completed.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function orderStatus(order: FloorOrder, status: "preparing" | "ready" | "served") {
    setBusy(`status:${order.id}:${status}`);
    try {
      const updated = await staffApi<FloorOrder>(`/api/orders/${order.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      if (status === "preparing") {
        const prefs = loadKitchenPrefs();
        if (prefs.autoPrintOnAccept) {
          await printKitchenTicket(updated, {
            restaurantName,
            paperWidth: prefs.paperWidth,
            reprint: false,
            copies: prefs.copies,
          });
          await staffApi(`/api/orders/${order.id}/printed`, { method: "POST", body: "{}" }).catch(
            () => {}
          );
        }
      }
      await onRefresh();
      toast.success(`${order.number} moved to ${status}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function markPaid(order: FloorOrder) {
    setBusy(`paid:${order.id}`);
    try {
      await staffApi(`/api/orders/${order.id}/mark-paid`, { method: "POST", body: "{}" });
      await onRefresh();
      toast.success(`${order.number} marked paid.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function moveOrder(order: FloorOrder) {
    if (!moveTargetId) {
      toast.error("Select a destination table first.");
      return;
    }
    setBusy(`move:${order.id}`);
    try {
      const updated = await staffApi<FloorOrder>(`/api/orders/${order.id}/move`, {
        method: "POST",
        body: JSON.stringify({ targetTableId: moveTargetId }),
      });
      await onRefresh();
      setMovingOrderId("");
      setMoveTargetId("");
      toast.success(`${order.number} moved to ${updated.tableLabel}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function mergeTable() {
    if (!table || !mergeTargetId) {
      toast.error("Select the table to merge into.");
      return;
    }
    setBusy("merge");
    try {
      const res = await staffApi<{
        targetTable: { label: string };
        movedOrders: number;
        combinedBill: boolean;
      }>("/api/tables/merge", {
        method: "POST",
        body: JSON.stringify({
          sourceTableId: table.table.id,
          targetTableId: mergeTargetId,
          combineBills,
        }),
      });
      await onRefresh();
      toast.success(
        res.combinedBill
          ? `${table.table.label} merged into ${res.targetTable.label} (bills combined).`
          : `${table.table.label} merged into ${res.targetTable.label}.`
      );
      setMerging(false);
      onMerged?.();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function printTicket(o: FloorOrder) {
    setBusy(`print:${o.id}`);
    try {
      const prefs = loadKitchenPrefs();
      await printKitchenTicket(o, {
        restaurantName,
        paperWidth: prefs.paperWidth,
        reprint: (o.kitchenPrintCount ?? 0) > 0,
        copies: prefs.copies,
      });
      await staffApi(`/api/orders/${o.id}/printed`, { method: "POST", body: "{}" }).catch(() => {});
      toast.success(`Printed ${o.number} (${prefs.paperWidth}).`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function printReceipt(o: FloorOrder) {
    setBusy(`rec:${o.id}`);
    try {
      const prefs = loadKitchenPrefs();
      const rec = await staffApi<ThermalReceipt>(`/api/orders/${o.id}/receipt`);
      await printGuestReceipt(rec, { paperWidth: prefs.paperWidth });
      toast.success(`Receipt ${rec.number} sent to ${prefs.paperWidth} printer.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <aside className={compact ? "grid gap-4" : "fl-inspector"}>
      <div className={compact ? "fl-inspector-head rounded-[22px]" : "fl-inspector-head"}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-heading text-[24px] font-bold leading-tight tracking-tight">
                {table.table.label}
              </h2>
              <Badge
                tone={table.state === "occupied" ? "lime" : meta.tone}
                dot
                live={table.state === "calling"}
              >
                {meta.label}
              </Badge>
            </div>
            <p className="mt-1 text-[13px] text-white/70">
              {table.table.seats || 4} seats
              {table.table.zone ? ` · ${table.table.zone}` : ""}
              {table.guestName ? ` · ${table.guestName}` : ""}
            </p>
          </div>
          <a
            href={`/t/${table.table.token}`}
            target="_blank"
            rel="noreferrer"
            className="u-btn u-btn-sm u-btn-icon bg-white/10 text-white hover:bg-white/20"
            title="Open guest QR menu"
            aria-label={`Open guest menu for ${table.table.label}`}
          >
            <IconExternal size={16} />
          </a>
        </div>

        {canCreatePos ? (
          <Button
            variant="lime"
            block
            className="mt-4"
            leading={<IconPlus size={17} />}
            onClick={() => onNewOrderForTable(table.table.id)}
          >
            Take order for {table.table.label}
          </Button>
        ) : null}
      </div>

      <div className={compact ? "grid gap-4" : "grid gap-4 p-4"}>
        {/* Open waiter calls */}
        {table.calls.length > 0 ? (
          <div className="grid gap-2">
            <p className="label text-[#b91c1c]">Calling waiter</p>
            {table.calls.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#dc2626]/25 bg-[#fef2f2] px-3.5 py-2.5"
              >
                <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#991b1b]">
                  <IconBell size={15} />
                  <span>{CALL_REASON_LABEL[c.reason] || c.reason}</span>
                  <span className="text-[11.5px] font-normal opacity-75">
                    · {when(c.createdAt)}
                  </span>
                </div>
                {can("calls.update") ? (
                  <div className="flex gap-1.5">
                    {c.status === "open" ? (
                      <Button
                        size="sm"
                        variant="white"
                        loading={busy === `call:${c.id}:ack`}
                        onClick={() => callAction(c.id, "ack")}
                      >
                        On it
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="dark"
                      leading={<IconCheck size={14} />}
                      loading={busy === `call:${c.id}:done`}
                      onClick={() => callAction(c.id, "done")}
                    >
                      Done
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        {/* Active / unpaid orders */}
        <div className="grid gap-2.5">
          <div className="flex items-center justify-between">
            <p className="label text-slate">Checks ({table.orders.length})</p>
            {table.unpaidTotal > 0 ? (
              <span className="money text-[13px] font-bold text-[#92400e]">
                Unpaid {money(table.unpaidTotal, currency)}
              </span>
            ) : null}
          </div>

          {table.orders.length === 0 ? (
            <div className="rounded-2xl bg-[#f6f8fb] px-4 py-6 text-center text-[13.5px] text-slate">
              Table is free. Tap <strong>Take order</strong> above to open a dine-in check.
            </div>
          ) : (
            table.orders.map((o) => (
              <div
                key={o.id}
                className="grid gap-3 rounded-2xl border border-[rgba(11,31,51,0.09)] bg-[#fbfcfe] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[13.5px] font-bold text-midnight">
                        {o.number}
                      </span>
                      <Badge
                        tone={
                          o.status === "ready"
                            ? "lime"
                            : o.status === "preparing"
                              ? "amber"
                              : o.status === "served"
                                ? "green"
                                : "blue"
                        }
                      >
                        <span className="capitalize">{o.status.replace(/_/g, " ")}</span>
                      </Badge>
                      <Badge tone={o.paymentStatus === "paid" ? "green" : "amber"} dot>
                        {o.paymentStatus === "paid" ? "Paid" : "Unpaid"}
                      </Badge>
                    </div>
                    {o.mergedFromTables && o.mergedFromTables.length > 0 ? (
                      <p className="mt-0.5 text-[11.5px] font-medium text-scan">
                        Merged from {o.mergedFromTables.join(", ")}
                      </p>
                    ) : null}
                  </div>
                  <span className="money font-heading text-[16px] font-bold">
                    {money(o.total, currency)}
                  </span>
                </div>

                <ul className="grid gap-2 border-y border-[rgba(11,31,51,0.06)] py-2.5 text-[13px]">
                  {o.lines.map((ln, idx) => (
                    <li key={ln.id || idx} className="flex items-center justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-white text-slate/45 shadow-[0_1px_2px_rgba(11,31,51,0.08)]">
                          {ln.photoUrl ? (
                            <img
                              src={ln.photoUrl}
                              alt={ln.name}
                              width={36}
                              height={36}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <IconImage size={15} />
                          )}
                        </span>
                        <span className="min-w-0 truncate font-medium text-midnight">
                          <span className="mr-1.5 font-mono text-[11.5px] font-semibold text-scan">
                            {ln.qty}×
                          </span>
                          {ln.name}
                        </span>
                      </div>
                      <span className="money shrink-0 text-slate">
                        {money(ln.lineTotal ?? (ln.unitPrice || 0) * ln.qty, currency)}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap gap-1.5">
                  {o.status === "new" && can("orders.prepare") ? (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busy === `status:${o.id}:preparing`}
                      onClick={() => orderStatus(o, "preparing")}
                    >
                      Start
                    </Button>
                  ) : null}
                  {o.status === "preparing" && can("orders.prepare") ? (
                    <Button
                      size="sm"
                      variant="lime"
                      loading={busy === `status:${o.id}:ready`}
                      onClick={() => orderStatus(o, "ready")}
                    >
                      Ready
                    </Button>
                  ) : null}
                  {o.status === "ready" && can("orders.serve") ? (
                    <Button
                      size="sm"
                      variant="dark"
                      loading={busy === `status:${o.id}:served`}
                      onClick={() => orderStatus(o, "served")}
                    >
                      Served
                    </Button>
                  ) : null}
                  {o.paymentStatus !== "paid" && can("orders.payment") ? (
                    <>
                      <Button
                        size="sm"
                        variant="lime"
                        leading={<IconSend size={13} />}
                        onClick={() =>
                          setMomoOrder({
                            id: o.id,
                            number: o.number,
                            tableLabel: o.tableLabel,
                            total: o.total,
                            guestName: o.guestName,
                            guestPhone: o.guestPhone,
                            status: o.status,
                            lines: o.lines,
                          })
                        }
                      >
                        MoMo prompt
                      </Button>
                      <Button
                        size="sm"
                        variant="soft"
                        loading={busy === `paid:${o.id}`}
                        onClick={() => markPaid(o)}
                      >
                        Mark paid
                      </Button>
                    </>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon
                    title="Print 80mm kitchen ticket"
                    aria-label="Print 80mm kitchen ticket"
                    loading={busy === `print:${o.id}`}
                    onClick={() => printTicket(o)}
                  >
                    <IconPrinter size={15} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon
                    title="Print 80mm guest receipt"
                    aria-label="Print 80mm guest receipt"
                    loading={busy === `rec:${o.id}`}
                    onClick={() => printReceipt(o)}
                  >
                    <IconReceipt size={15} />
                  </Button>
                  {canMoveOrMerge && otherTables.length > 0 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setMovingOrderId(movingOrderId === o.id ? "" : o.id)}
                    >
                      Move
                    </Button>
                  ) : null}
                </div>

                {movingOrderId === o.id ? (
                  <div className="grid gap-2.5 rounded-xl bg-white p-3 ring-1 ring-black/10">
                    <Field label="Move order to table">
                      <Select
                        value={moveTargetId}
                        onChange={setMoveTargetId}
                        placeholder="Choose destination table"
                        options={otherTables.map((t) => ({
                          value: t.table.id,
                          label: `${t.table.label} (${FLOOR_STATE_META[t.state].label})`,
                        }))}
                      />
                    </Field>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setMovingOrderId("")}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        loading={busy === `move:${o.id}`}
                        disabled={!moveTargetId}
                        onClick={() => moveOrder(o)}
                      >
                        Confirm move
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>

        {/* Merge table control */}
        {canMoveOrMerge &&
        otherTables.length > 0 &&
        (table.orders.length > 0 || table.calls.length > 0) ? (
          <div className="rounded-2xl border border-[rgba(11,31,51,0.08)] bg-[#f6f8fb] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-midnight">Merge table</p>
                <p className="text-[12px] text-slate">Combine checks or move full party.</p>
              </div>
              <Button size="sm" variant="white" onClick={() => setMerging((v) => !v)}>
                {merging ? "Close" : "Merge"}
              </Button>
            </div>
            {merging ? (
              <div className="mt-3 grid gap-3 border-t border-[rgba(11,31,51,0.08)] pt-3">
                <Field label="Merge into">
                  <Select
                    value={mergeTargetId}
                    onChange={setMergeTargetId}
                    placeholder="Select destination table"
                    options={otherTables.map((t) => ({
                      value: t.table.id,
                      label: `${t.table.label} (${FLOOR_STATE_META[t.state].label})`,
                    }))}
                  />
                </Field>
                <Switch
                  label="Combine unpaid bills into one check"
                  checked={combineBills}
                  onChange={setCombineBills}
                />
                <Button
                  size="md"
                  variant="dark"
                  block
                  loading={busy === "merge"}
                  disabled={!mergeTargetId}
                  onClick={mergeTable}
                >
                  Merge {table.table.label}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <MoMoPromptSheet
        order={momoOrder}
        currency={currency}
        restaurantName={restaurantName}
        onClose={() => setMomoOrder(null)}
        onSettled={onRefresh}
      />
    </aside>
  );
}
