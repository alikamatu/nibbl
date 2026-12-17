"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  COLS,
  COL_NAME,
  COL_TONE,
  DishPhotoLightbox,
  OrderCard,
  OrderListRow,
  colOf,
  type Col,
  type LightboxPhoto,
  type Order,
} from "@/components/dash/OrderCard";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { SetupCard } from "@/components/dash/SetupCard";
import { PageHeader, errText, staffApi, useCurrency, useStaff } from "@/components/dash/Shell";
import { MoMoPromptSheet, type MoMoTargetOrder } from "@/components/floor/MoMoPromptSheet";
import { PosOrderSheet } from "@/components/floor/PosOrderSheet";
import type { FloorSnapshot, FloorTable } from "@/components/floor/types";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Input,
  LinkButton,
  Segmented,
  Select,
  Skeleton,
  useConfirm,
  useMedia,
  useToast,
} from "@/components/ui";
import {
  IconCollapse,
  IconExpand,
  IconImage,
  IconKitchen,
  IconOrders,
  IconPlus,
  IconSearch,
  IconX,
} from "@/components/ui/icons";
import { API, money } from "@/lib/format";
import { loadKitchenPrefs } from "@/lib/kitchenPrefs";
import { useAccess } from "@/lib/rbac";
import { printGuestReceipt, printKitchenTicket, type ThermalReceipt } from "@/lib/thermalPrint";
import "@/components/dash/orders.css";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

type OrderStats = {
  totalOrders: number;
  paidOrders: number;
  unpaidOrders: number;
  unpaidBalance: number;
  grossSales: number;
  tips: number;
  averageOrderValue: number;
  activeInKitchen: number;
};

const CHANNEL_OPTIONS = [
  { value: "all", label: "All channels" },
  { value: "qr", label: "QR Table" },
  { value: "dine_in", label: "POS Dine-in" },
  { value: "walk_in", label: "Walk-in" },
  { value: "phone", label: "Phone order" },
];

export default function OrdersPage() {
  const currency = useCurrency();
  const profile = useStaff();
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAccess();
  const isMobile = useMedia("(max-width: 767px)");
  const filter = usePeriodBranch({ defaultPreset: "today" });

  const [orders, setOrders] = useState<Order[] | null>(null);
  const [stats, setStats] = useState<OrderStats | null>(null);
  const [channel, setChannel] = useState("all");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [view, setView] = useState<"board" | "list">("board");

  // Only one section panel may be expanded at a time (null = 4-column board).
  const [expandedCol, setExpandedCol] = useState<Col | null>(null);
  const mobileInitRef = useRef(false);

  // Expanded order cards (individual tickets expanded for full details).
  const [openOrders, setOpenOrders] = useState<Record<string, boolean>>({});
  const [lightbox, setLightbox] = useState<LightboxPhoto | null>(null);

  // Quick filter inside the currently expanded section panel.
  const [query, setQuery] = useState("");
  const [unpaidOnly, setUnpaidOnly] = useState(false);

  // Waiter POS quick-order sheet & Direct MoMo prompt sheet right from Orders.
  const [posOpen, setPosOpen] = useState(false);
  const [floorTables, setFloorTables] = useState<FloorTable[]>([]);
  const [momoOrder, setMomoOrder] = useState<MoMoTargetOrder | null>(null);

  // Live clock for wait timers (refreshes every 30s).
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Docked panel pulse tracking when a new order arrives via WebSocket/poll.
  const [pulsing, setPulsing] = useState<Partial<Record<Col, boolean>>>({});
  const seenIdsRef = useRef<Record<Col, Set<string>> | null>(null);
  const pulseTimersRef = useRef<Partial<Record<Col, ReturnType<typeof setTimeout>>>>({});

  // FLIP layout transition refs across the 4 section panels.
  const panelRefs = useRef<Record<Col, HTMLElement | null>>({
    new: null,
    preparing: null,
    ready: null,
    served: null,
  });
  const rectsBeforeRef = useRef<Map<Col, DOMRect> | null>(null);

  const ordersUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (filter.branchId) params.set("branchId", filter.branchId);
    if (channel !== "all") params.set("channel", channel);
    if (filter.preset !== "today") {
      if (filter.fromIso) params.set("from", filter.fromIso);
      if (filter.toIso) params.set("to", filter.toIso);
    }
    const qs = params.toString();
    return qs ? `/api/orders?${qs}` : "/api/orders";
  }, [filter.branchId, filter.preset, filter.fromIso, filter.toIso, channel]);

  const statsUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (filter.fromIso) params.set("from", filter.fromIso);
    if (filter.toIso) params.set("to", filter.toIso);
    if (filter.branchId) params.set("branchId", filter.branchId);
    const qs = params.toString();
    return qs ? `/api/orders/stats?${qs}` : "/api/orders/stats";
  }, [filter.fromIso, filter.toIso, filter.branchId]);

  const urlsRef = useRef({ ordersUrl, statsUrl });
  urlsRef.current = { ordersUrl, statsUrl };

  async function load() {
    try {
      const [list, st] = await Promise.all([
        staffApi<Order[]>(urlsRef.current.ordersUrl),
        staffApi<OrderStats>(urlsRef.current.statsUrl).catch(() => null),
      ]);
      setOrders(list);
      if (st) setStats(st);
      setErr("");
    } catch (e) {
      setErr(errText(e));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordersUrl, statsUrl]);

  useEffect(() => {
    const ws = new WebSocket(
      `${API.replace("http", "ws")}/api/ws?token=${localStorage.getItem("nibbl.staff.token") || ""}`
    );
    ws.onmessage = () => void load();
    const poll = setInterval(() => void load(), 5000);
    const clock = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      ws.close();
      clearInterval(poll);
      clearInterval(clock);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On phones, start in single-panel focus mode (first non-empty open section, or "new").
  useEffect(() => {
    if (!isMobile || mobileInitRef.current || !orders) return;
    mobileInitRef.current = true;
    const firstActive = COLS.find((c) => orders.some((o) => o.status === c)) || "new";
    setExpandedCol((prev) => prev ?? firstActive);
  }, [isMobile, orders]);

  // Escape collapses the expanded panel back to the 4-column board on desktop/tablet.
  useEffect(() => {
    if (!expandedCol || isMobile || lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") selectExpanded(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedCol, isMobile, lightbox]);

  // Pulse docked panels whenever a newly arrived order enters one of them.
  useEffect(() => {
    if (!orders) return;
    const nextMap: Record<Col, Set<string>> = {
      new: new Set(),
      preparing: new Set(),
      ready: new Set(),
      served: new Set(),
    };
    for (const o of orders) {
      if (o.status in nextMap) nextMap[o.status as Col].add(o.id);
    }
    const prev = seenIdsRef.current;
    seenIdsRef.current = nextMap;
    if (!prev || !expandedCol) return;

    for (const c of COLS) {
      if (c === expandedCol) continue;
      let hasNew = false;
      nextMap[c].forEach((id) => {
        if (!prev[c].has(id)) hasNew = true;
      });
      if (hasNew) {
        setPulsing((p) => ({ ...p, [c]: true }));
        if (pulseTimersRef.current[c]) clearTimeout(pulseTimersRef.current[c]);
        pulseTimersRef.current[c] = setTimeout(() => {
          setPulsing((p) => ({ ...p, [c]: false }));
        }, 2600);
      }
    }
  }, [orders, expandedCol]);

  useEffect(() => {
    const timers = pulseTimersRef.current;
    return () => {
      for (const c of COLS) {
        if (timers[c]) clearTimeout(timers[c]);
      }
    };
  }, []);

  // Snapshot current panel rects right before changing expandedCol, then animate via FLIP.
  function selectExpanded(next: Col | null) {
    const snap = new Map<Col, DOMRect>();
    for (const c of COLS) {
      const el = panelRefs.current[c];
      if (el) snap.set(c, el.getBoundingClientRect());
    }
    rectsBeforeRef.current = snap;
    setExpandedCol(next);
    setQuery("");
    setUnpaidOnly(false);
    if (next) {
      setPulsing((p) => (p[next] ? { ...p, [next]: false } : p));
    }
  }

  useLayoutEffect(() => {
    const before = rectsBeforeRef.current;
    rectsBeforeRef.current = null;
    if (!before || view !== "board") return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    for (const c of COLS) {
      const el = panelRefs.current[c];
      const prev = before.get(c);
      if (!el || !prev || typeof el.animate !== "function") continue;
      const next = el.getBoundingClientRect();
      if (!next.width || !next.height) continue;
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      const sx = clamp(prev.width / next.width, 0.78, 1.28);
      const sy = clamp(prev.height / next.height, 0.84, 1.18);
      if (
        Math.abs(dx) < 1 &&
        Math.abs(dy) < 1 &&
        Math.abs(sx - 1) < 0.02 &&
        Math.abs(sy - 1) < 0.02
      ) {
        continue;
      }
      el.style.transformOrigin = "top left";
      const anim = el.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.9 },
          { transform: "translate(0, 0) scale(1, 1)", opacity: 1 },
        ],
        {
          duration: 420,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }
      );
      anim.onfinish = () => {
        el.style.transformOrigin = "";
      };
    }
  }, [expandedCol, view]);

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

  async function printTicket(o: Order, reprint: boolean) {
    setBusy(o.id + "print");
    try {
      const prefs = loadKitchenPrefs();
      await printKitchenTicket(o, {
        restaurantName: profile?.restaurant.name,
        paperWidth: prefs.paperWidth,
        reprint,
        copies: prefs.copies,
      });
      await staffApi(`/api/orders/${o.id}/printed`, { method: "POST", body: "{}" }).catch(() => {});
      await load();
      toast.success(`Printed ${o.tableLabel} (${prefs.paperWidth}).`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function printReceipt(o: Order) {
    setBusy(o.id + "receipt");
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

  const move = (o: Order, status: Col) =>
    run(
      o.id + status,
      async () => {
        const updated = await staffApi<Order>(`/api/orders/${o.id}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        });
        if (status === "preparing") {
          const prefs = loadKitchenPrefs();
          if (prefs.autoPrintOnAccept) {
            await printKitchenTicket(updated, {
              restaurantName: profile?.restaurant.name,
              paperWidth: prefs.paperWidth,
              reprint: false,
              copies: prefs.copies,
            });
            await staffApi(`/api/orders/${o.id}/printed`, { method: "POST", body: "{}" }).catch(
              () => {}
            );
          }
        }
      },
      `${o.tableLabel} is ${COL_NAME[status].toLowerCase()}.`
    );

  const paid = (o: Order) =>
    run(
      o.id + "paid",
      () => staffApi(`/api/orders/${o.id}/mark-paid`, { method: "POST", body: "{}" }),
      `${o.tableLabel} marked paid.`
    );

  async function cancelOrder(o: Order) {
    const ok = await confirm({
      title: `Cancel order for ${o.tableLabel}?`,
      body: "This removes the order from the live board and releases any reserved coupon.",
      confirm: "Cancel order",
      tone: "danger",
    });
    if (!ok) return;
    await run(
      o.id + "cancel",
      () => staffApi(`/api/orders/${o.id}/cancel`, { method: "POST", body: "{}" }),
      `${o.tableLabel} order cancelled.`
    );
  }

  function toggleOrder(id: string) {
    setOpenOrders((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const byCol = useMemo(() => {
    const grouped: Record<Col, Order[]> = { new: [], preparing: [], ready: [], served: [] };
    for (const o of orders || []) {
      const col = colOf(o);
      if (col) grouped[col].push(o);
    }
    return grouped;
  }, [orders]);

  const open = orders?.filter((o) => o.status !== "served").length ?? 0;

  // Filtered list for the expanded section panel.
  const expandedOrders = useMemo(() => {
    if (!expandedCol) return [];
    const base = byCol[expandedCol];
    const q = query.trim().toLowerCase();
    return base.filter((o) => {
      if (unpaidOnly && o.paymentStatus === "paid") return false;
      if (!q) return true;
      if (o.tableLabel.toLowerCase().includes(q)) return true;
      if (o.number?.toLowerCase().includes(q)) return true;
      if (o.guestName?.toLowerCase().includes(q)) return true;
      return o.lines.some(
        (l) =>
          l.name.toLowerCase().includes(q) ||
          l.notes?.toLowerCase().includes(q) ||
          l.modifiers?.some((m) => m.name.toLowerCase().includes(q))
      );
    });
  }, [byCol, expandedCol, query, unpaidOnly]);

  const dockedCols = expandedCol ? COLS.filter((c) => c !== expandedCol) : [];

  const sharedCardProps = {
    nowMs,
    currency,
    busy,
    can,
    move,
    paid,
    cancel: cancelOrder,
    onZoomPhoto: setLightbox,
    onPrintTicket: (o: Order) => printTicket(o, (o.kitchenPrintCount ?? 0) > 0),
    onPrintReceipt: printReceipt,
    onMoMoPrompt: (o: Order) =>
      setMomoOrder({
        id: o.id,
        number: o.number,
        tableLabel: o.tableLabel,
        total: o.total,
        guestName: o.guestName,
        guestPhone: o.guestPhone,
        status: o.status,
        lines: o.lines,
      }),
  };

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
              ? `${open} open ${open === 1 ? "order" : "orders"}. Expand any stage to focus, or tap an order for full details.`
              : "All caught up. New orders appear here as guests place them."
            : "Connecting to the kitchen board…"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can("orders.serve") || can("orders.prepare") || can("orders.payment") ? (
              <Button
                size="sm"
                leading={<IconPlus size={16} />}
                onClick={() => {
                  const q = filter.branchId
                    ? `?branchId=${encodeURIComponent(filter.branchId)}`
                    : "";
                  staffApi<FloorSnapshot>(`/api/floor${q}`)
                    .then((s) => setFloorTables(s.tables || []))
                    .catch(() => {});
                  setPosOpen(true);
                }}
              >
                New order
              </Button>
            ) : null}
            <LinkButton
              href="/kitchen"
              variant="dark"
              size="sm"
              leading={<IconKitchen size={16} />}
            >
              Kitchen display
            </LinkButton>
            <Segmented
              label="Layout"
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { value: "board", label: "Board" },
                { value: "list", label: "List" },
              ]}
              className="w-full sm:w-[180px]"
            />
          </div>
        }
      />

      <PeriodBranchBar
        state={filter}
        className="mb-4"
        extra={
          <Select
            size="sm"
            aria-label="Filter by channel"
            sheetTitle="Order channel"
            value={channel}
            onChange={setChannel}
            options={CHANNEL_OPTIONS}
            className="min-w-[140px]"
          />
        }
      />

      {stats ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="dash-stat">
            <p className="label text-slate">Paid sales · {filter.periodLabel}</p>
            <p className="dash-stat-value money">{money(stats.grossSales, currency)}</p>
            <p className="text-[13px] text-slate">
              {stats.paidOrders} paid {stats.paidOrders === 1 ? "order" : "orders"}
            </p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Average check</p>
            <p className="dash-stat-value money">
              {money(Math.round(stats.averageOrderValue), currency)}
            </p>
            <p className="text-[13px] text-slate">
              {stats.tips > 0
                ? `+ ${money(stats.tips, currency)} tips`
                : `${stats.totalOrders} total orders`}
            </p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Open unpaid</p>
            <p
              className={`dash-stat-value money ${stats.unpaidBalance > 0 ? "text-amber-700" : ""}`}
            >
              {money(stats.unpaidBalance, currency)}
            </p>
            <p className="text-[13px] text-slate">
              {stats.unpaidOrders} {stats.unpaidOrders === 1 ? "order" : "orders"} awaiting payment
            </p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Active in kitchen</p>
            <p className="dash-stat-value text-scan">{stats.activeInKitchen}</p>
            <p className="text-[13px] text-slate">{filter.activeBranchName}</p>
          </div>
        </div>
      ) : null}

      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}

      {orders === null ? (
        <div className="ord-board">
          {COLS.map((c) => (
            <div key={c} className="ord-panel">
              <Skeleton className="mx-1 mb-4 mt-1 h-5 w-24" />
              <Skeleton className="h-44 rounded-[22px]" />
            </div>
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState icon={<IconOrders size={26} />} title="No orders yet">
          When a guest scans a table card and orders, it lands here for the kitchen and the floor.
        </EmptyState>
      ) : view === "board" ? (
        <div className="ord-board" data-expanded={expandedCol ? "true" : undefined}>
          {expandedCol ? (
            <>
              {/* Expanded full-width active section panel */}
              <section
                key={expandedCol}
                ref={(el) => {
                  panelRefs.current[expandedCol] = el;
                }}
                className="ord-panel ord-panel-expanded"
                aria-labelledby={`col-${expandedCol}`}
              >
                <div className="ord-panel-head">
                  <div className="flex items-center gap-2.5">
                    <span className="ord-status-dot" data-status={expandedCol} aria-hidden="true" />
                    <h2
                      id={`col-${expandedCol}`}
                      className="font-heading text-[20px] font-bold tracking-tight text-midnight"
                    >
                      {COL_NAME[expandedCol]}
                    </h2>
                    <Badge tone={COL_TONE[expandedCol]}>{byCol[expandedCol].length}</Badge>
                  </div>

                  {/* Quick filter bar + collapse button */}
                  <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                    {byCol[expandedCol].length > 0 ? (
                      <>
                        <Input
                          size="sm"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Table, dish, or #ORD…"
                          start={<IconSearch size={15} />}
                          end={
                            query ? (
                              <button
                                type="button"
                                aria-label="Clear search"
                                onClick={() => setQuery("")}
                                className="text-slate hover:text-midnight"
                              >
                                <IconX size={14} />
                              </button>
                            ) : undefined
                          }
                          wrapClassName="w-full sm:w-[230px]"
                          aria-label={`Filter ${COL_NAME[expandedCol]} orders`}
                        />
                        <button
                          type="button"
                          onClick={() => setUnpaidOnly((v) => !v)}
                          aria-pressed={unpaidOnly}
                          className={`h-9 rounded-full px-3.5 text-xs font-semibold transition ${
                            unpaidOnly
                              ? "bg-midnight text-white"
                              : "border border-[rgba(11,31,51,0.1)] bg-white text-midnight hover:border-[rgba(11,31,51,0.25)]"
                          }`}
                        >
                          Unpaid only
                        </button>
                      </>
                    ) : null}

                    {!isMobile ? (
                      <button
                        type="button"
                        className="ord-expand-btn"
                        onClick={() => selectExpanded(null)}
                        aria-label={`Collapse ${COL_NAME[expandedCol]} panel`}
                        title="Back to 4-column board (Esc)"
                      >
                        <IconCollapse size={14} />
                        <span>All columns</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                {expandedOrders.length > 0 ? (
                  <div className="ord-tickets">
                    {expandedOrders.map((o) => (
                      <OrderCard
                        key={o.id}
                        o={o}
                        expanded={!!openOrders[o.id]}
                        onToggle={() => toggleOrder(o.id)}
                        {...sharedCardProps}
                      />
                    ))}
                  </div>
                ) : byCol[expandedCol].length > 0 ? (
                  <div className="flex flex-col items-center gap-3 rounded-[20px] border-2 border-dashed border-[rgba(11,31,51,0.08)] px-5 py-10 text-center">
                    <p className="text-sm font-medium text-slate">
                      No {COL_NAME[expandedCol].toLowerCase()} orders match your filter.
                    </p>
                    <Button
                      size="sm"
                      variant="soft"
                      onClick={() => {
                        setQuery("");
                        setUnpaidOnly(false);
                      }}
                    >
                      Reset filters
                    </Button>
                  </div>
                ) : (
                  <p className="rounded-[20px] border-2 border-dashed border-[rgba(11,31,51,0.08)] px-4 py-12 text-center text-sm text-slate">
                    Nothing {COL_NAME[expandedCol].toLowerCase()} right now
                  </p>
                )}
              </section>

              {/* Docked bottom strip of the other 3 panels */}
              <nav className="ord-dock" aria-label="Other order stages">
                {dockedCols.map((status) => {
                  const list = byCol[status];
                  const tablesPreview = list
                    .slice(0, 3)
                    .map((o) => o.tableLabel)
                    .join(", ");
                  const previewPhotos = list
                    .flatMap((o) => o.lines)
                    .map((l) => l.photoUrl)
                    .filter((u): u is string => Boolean(u))
                    .slice(0, 3);
                  return (
                    <button
                      key={status}
                      ref={(el) => {
                        panelRefs.current[status] = el;
                      }}
                      type="button"
                      className="ord-dock-card"
                      data-pulsing={pulsing[status] || undefined}
                      onClick={() => selectExpanded(status)}
                      aria-label={`Expand ${COL_NAME[status]} (${list.length} orders)`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="ord-status-dot"
                            data-status={status}
                            aria-hidden="true"
                          />
                          <span className="truncate font-heading text-[14px] font-bold tracking-tight text-midnight sm:text-[15px]">
                            {COL_NAME[status]}
                          </span>
                        </span>
                        <Badge
                          key={list.length}
                          tone={COL_TONE[status]}
                          className={pulsing[status] ? "u-bump" : undefined}
                        >
                          {list.length}
                        </Badge>
                      </div>

                      <div className="hidden items-center justify-between gap-2 sm:flex">
                        <p className="truncate text-[12px] text-slate">
                          {list.length > 0
                            ? `${tablesPreview}${list.length > 3 ? ` +${list.length - 3}` : ""}`
                            : `Nothing ${COL_NAME[status].toLowerCase()}`}
                        </p>
                        {previewPhotos.length > 0 ? (
                          <div className="ord-thumb-stack shrink-0">
                            {previewPhotos.map((u, idx) => (
                              <span key={`${u}-${idx}`} className="ord-thumb-mini">
                                <img src={u} alt="" width={28} height={28} loading="lazy" />
                              </span>
                            ))}
                          </div>
                        ) : list.length > 0 ? (
                          <span className="ord-thumb-mini shrink-0">
                            <IconImage size={12} />
                          </span>
                        ) : (
                          <IconExpand size={14} className="shrink-0 text-slate/60" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </nav>
            </>
          ) : (
            /* Default 4-column overview board */
            COLS.map((status) => {
              const list = byCol[status];
              return (
                <section
                  key={status}
                  ref={(el) => {
                    panelRefs.current[status] = el;
                  }}
                  className="ord-panel"
                  aria-labelledby={`col-${status}`}
                >
                  <div className="ord-panel-head">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="ord-status-dot" data-status={status} aria-hidden="true" />
                      <h2
                        id={`col-${status}`}
                        className="truncate font-heading text-[16px] font-bold tracking-tight text-midnight"
                      >
                        {COL_NAME[status]}
                      </h2>
                      <Badge tone={COL_TONE[status]}>{list.length}</Badge>
                    </div>
                    <button
                      type="button"
                      className="ord-expand-btn"
                      onClick={() => selectExpanded(status)}
                      aria-label={`Expand ${COL_NAME[status]} panel`}
                      title={`Expand ${COL_NAME[status]}`}
                    >
                      <IconExpand size={14} />
                    </button>
                  </div>

                  <div className="ord-tickets">
                    {list.length ? (
                      list.map((o) => (
                        <OrderCard
                          key={o.id}
                          o={o}
                          expanded={!!openOrders[o.id]}
                          onToggle={() => toggleOrder(o.id)}
                          {...sharedCardProps}
                        />
                      ))
                    ) : (
                      <p className="rounded-[20px] border-2 border-dashed border-[rgba(11,31,51,0.08)] px-4 py-8 text-center text-sm text-slate">
                        Nothing {COL_NAME[status].toLowerCase()}
                      </p>
                    )}
                  </div>
                </section>
              );
            })
          )}
        </div>
      ) : (
        <ul className="u-surface dash-list overflow-hidden" aria-label="Orders">
          {orders.map((o) => (
            <OrderListRow
              key={o.id}
              o={o}
              expanded={!!openOrders[o.id]}
              onToggle={() => toggleOrder(o.id)}
              {...sharedCardProps}
            />
          ))}
        </ul>
      )}

      <DishPhotoLightbox photo={lightbox} onClose={() => setLightbox(null)} />
      <PosOrderSheet
        open={posOpen}
        tables={floorTables}
        currency={currency}
        restaurantName={profile?.restaurant.name}
        onClose={() => setPosOpen(false)}
        onCreated={load}
      />
      <MoMoPromptSheet
        order={momoOrder}
        currency={currency}
        restaurantName={profile?.restaurant.name}
        onClose={() => setMomoOrder(null)}
        onSettled={load}
      />
    </>
  );
}
