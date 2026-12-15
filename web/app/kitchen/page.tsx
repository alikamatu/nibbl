"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Logo } from "@/components/Logo";
import { errText, staffApi } from "@/components/dash/Shell";
import { KitchenSettingsSheet } from "@/components/kitchen/KitchenSettingsSheet";
import { KitchenStockSheet, type KitchenStockItem } from "@/components/kitchen/KitchenStockSheet";
import {
  TicketCard,
  ticketElapsedSeconds,
  ticketUrgency,
  type KitchenOrder,
  type KitchenOrderLine,
} from "@/components/kitchen/TicketCard";
import {
  Badge,
  Button,
  EmptyState,
  LinkButton,
  Segmented,
  Skeleton,
  useToast,
} from "@/components/ui";
import {
  IconArrowLeft,
  IconCollapse,
  IconExpand,
  IconKitchen,
  IconPrinter,
  IconSettings,
  IconVolume,
  IconVolumeOff,
} from "@/components/ui/icons";
import { staffToken } from "@/lib/api";
import { API } from "@/lib/format";
import {
  loadKitchenPrefs,
  playKitchenChime,
  saveKitchenPrefs,
  type KitchenPrefs,
} from "@/lib/kitchenPrefs";
import { saveAccess, useAccess } from "@/lib/rbac";
import { printGuestReceipt, printKitchenTicket, type ThermalReceipt } from "@/lib/thermalPrint";
import "@/components/kitchen/kitchen.css";

type FilterTab = "active" | "new" | "preparing" | "ready" | "late";

type MeResponse = {
  restaurant: {
    id: string;
    name: string;
    logoUrl?: string;
    currency?: string;
    kitchenWarnMin?: number;
    kitchenLateMin?: number;
  };
  role?: string;
  roleName?: string;
  permissions?: string[];
};

export default function KitchenDisplayPage() {
  const router = useRouter();
  const toast = useToast();
  const { can } = useAccess();

  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [wsLive, setWsLive] = useState(false);
  const [filter, setFilter] = useState<FilterTab>("active");
  const [busyKey, setBusyKey] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [stockAlertCount, setStockAlertCount] = useState(0);
  const canStock = can("menu.availability") || can("menu.update");

  const [restaurantName, setRestaurantName] = useState("Kitchen");
  const [logoUrl, setLogoUrl] = useState("");
  const [currency, setCurrency] = useState("GHS");
  const [warnMin, setWarnMin] = useState(10);
  const [lateMin, setLateMin] = useState(18);
  const [prefs, setPrefs] = useState<KitchenPrefs>(() => loadKitchenPrefs());

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const restaurantNameRef = useRef(restaurantName);
  restaurantNameRef.current = restaurantName;

  const initializedRef = useRef(false);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const autoPrintedIdsRef = useRef<Set<string>>(new Set());
  const lateAlertedIdsRef = useRef<Set<string>>(new Set());

  function updatePrefs(next: KitchenPrefs) {
    setPrefs(next);
    saveKitchenPrefs(next);
  }

  const syncStockAlerts = useCallback((list: KitchenStockItem[]) => {
    const n = list.filter(
      (i) =>
        i.active !== false &&
        (i.soldOut || (i.trackStock && (i.stockRemaining ?? 0) <= (i.lowStockAt || 3)))
    ).length;
    setStockAlertCount(n);
  }, []);

  const loadStockCount = useCallback(async () => {
    try {
      const list = await staffApi<KitchenStockItem[]>("/api/items");
      syncStockAlerts(list || []);
    } catch {
      /* kitchen staff without menu.view/availability ignore */
    }
  }, [syncStockAlerts]);

  const triggerTicketPrint = useCallback(async (order: KitchenOrder, reprint: boolean) => {
    const p = prefsRef.current;
    await printKitchenTicket(order, {
      restaurantName: restaurantNameRef.current,
      paperWidth: p.paperWidth,
      reprint,
      copies: p.copies,
    });
    try {
      const updated = await staffApi<KitchenOrder>(`/api/orders/${order.id}/printed`, {
        method: "POST",
        body: "{}",
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
    } catch {
      /* non-blocking */
    }
  }, []);

  const loadOrders = useCallback(async () => {
    try {
      const list = await staffApi<KitchenOrder[]>("/api/orders");
      const activeList = (list || []).filter((o) => o.status !== "cancelled");

      if (!initializedRef.current) {
        initializedRef.current = true;
        for (const o of activeList) {
          seenOrderIdsRef.current.add(o.id);
          if (o.status === "preparing" || o.kitchenPrintedAt) {
            autoPrintedIdsRef.current.add(o.id);
          }
        }
      } else {
        let hasNew = false;
        for (const o of activeList) {
          if (!seenOrderIdsRef.current.has(o.id)) {
            seenOrderIdsRef.current.add(o.id);
            if (o.status === "new") hasNew = true;
          }
          if (
            prefsRef.current.autoPrintOnAccept &&
            o.status === "preparing" &&
            !o.kitchenPrintedAt &&
            !autoPrintedIdsRef.current.has(o.id)
          ) {
            autoPrintedIdsRef.current.add(o.id);
            void triggerTicketPrint(o, false);
          }
        }
        if (hasNew && prefsRef.current.soundEnabled) {
          playKitchenChime("new");
        }
      }

      setOrders(activeList);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setLoading(false);
    }
  }, [toast, triggerTicketPrint]);

  useEffect(() => {
    if (!staffToken()) {
      router.replace("/login?next=/kitchen");
      return;
    }
    staffApi<MeResponse>("/api/me")
      .then((me) => {
        if (me.restaurant?.name) setRestaurantName(me.restaurant.name);
        if (me.restaurant?.logoUrl) setLogoUrl(me.restaurant.logoUrl);
        if (me.restaurant?.currency) setCurrency(me.restaurant.currency);
        if (me.restaurant?.kitchenWarnMin) setWarnMin(me.restaurant.kitchenWarnMin);
        if (me.restaurant?.kitchenLateMin) setLateMin(me.restaurant.kitchenLateMin);
        saveAccess({ permissions: me.permissions ?? [], roleName: me.roleName, role: me.role });
      })
      .catch(() => {});

    void loadOrders();
    void loadStockCount();

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      const url = `${API.replace(/^http/, "ws")}/api/ws?token=${encodeURIComponent(
        staffToken() || ""
      )}`;
      ws = new WebSocket(url);
      ws.onopen = () => setWsLive(true);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as { type?: string };
          if (msg.type === "menu.changed") {
            void loadStockCount();
            return;
          }
        } catch {
          /* ignore */
        }
        void loadOrders();
      };
      ws.onclose = () => {
        setWsLive(false);
        if (!closed) reconnectTimer = setTimeout(connect, 3000);
      };
      ws.onerror = () => ws?.close();
    };
    connect();

    const poll = setInterval(() => void loadOrders(), 4000);
    const clock = setInterval(() => setNowMs(Date.now()), 1000);

    let wakeLock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    const requestWake = () => {
      if (nav.wakeLock) {
        nav.wakeLock
          .request("screen")
          .then((lock) => {
            wakeLock = lock;
          })
          .catch(() => {});
      }
    };
    requestWake();
    const onVis = () => {
      if (document.visibilityState === "visible") requestWake();
    };
    document.addEventListener("visibilitychange", onVis);

    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
      clearInterval(poll);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("fullscreenchange", onFs);
      void wakeLock?.release().catch(() => {});
    };
  }, [loadOrders, loadStockCount, router]);

  useEffect(() => {
    if (!prefs.soundEnabled || !prefs.lateChimeEnabled) return;
    let newlyLate = false;
    for (const o of orders) {
      if (o.status !== "new" && o.status !== "preparing") continue;
      if (
        ticketUrgency(o, nowMs, warnMin, lateMin) === "late" &&
        !lateAlertedIdsRef.current.has(o.id)
      ) {
        lateAlertedIdsRef.current.add(o.id);
        newlyLate = true;
      }
    }
    if (newlyLate) playKitchenChime("late");
  }, [orders, nowMs, warnMin, lateMin, prefs.soundEnabled, prefs.lateChimeEnabled]);

  const counts = useMemo(() => {
    let n = 0;
    let p = 0;
    let r = 0;
    let l = 0;
    for (const o of orders) {
      if (o.status === "new") n++;
      if (o.status === "preparing") p++;
      if (o.status === "ready") r++;
      if (
        (o.status === "new" || o.status === "preparing") &&
        ticketUrgency(o, nowMs, warnMin, lateMin) === "late"
      ) {
        l++;
      }
    }
    return { active: n + p, new: n, preparing: p, ready: r, late: l };
  }, [orders, nowMs, warnMin, lateMin]);

  const visibleOrders = useMemo(() => {
    const filtered = orders.filter((o) => {
      switch (filter) {
        case "active":
          return o.status === "new" || o.status === "preparing";
        case "new":
          return o.status === "new";
        case "preparing":
          return o.status === "preparing";
        case "ready":
          return o.status === "ready";
        case "late":
          return (
            (o.status === "new" || o.status === "preparing") &&
            ticketUrgency(o, nowMs, warnMin, lateMin) === "late"
          );
      }
    });
    return [...filtered].sort(
      (a, b) => Date.parse(a.createdAt || "") - Date.parse(b.createdAt || "")
    );
  }, [orders, filter, nowMs, warnMin, lateMin]);

  const allDayItems = useMemo(() => {
    const tally = new Map<string, number>();
    for (const o of orders) {
      if (o.status !== "new" && o.status !== "preparing") continue;
      for (const ln of o.lines) {
        if (ln.done) continue;
        tally.set(ln.name, (tally.get(ln.name) || 0) + ln.qty);
      }
    }
    return Array.from(tally.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
  }, [orders]);

  const avgPrepMin = useMemo(() => {
    const active = orders.filter((o) => o.status === "new" || o.status === "preparing");
    if (!active.length) return 0;
    const totalSec = active.reduce((s, o) => s + ticketElapsedSeconds(o, nowMs), 0);
    return Math.round(totalSec / active.length / 60);
  }, [orders, nowMs]);

  async function toggleLine(order: KitchenOrder, line: KitchenOrderLine) {
    const nextDone = !line.done;
    setOrders((prev) =>
      prev.map((o) =>
        o.id === order.id
          ? {
              ...o,
              lines: o.lines.map((l) => (l.id === line.id ? { ...l, done: nextDone } : l)),
            }
          : o
      )
    );
    setBusyKey(`line:${order.id}:${line.id}`);
    try {
      const updated = await staffApi<KitchenOrder>(
        `/api/orders/${order.id}/lines/${encodeURIComponent(line.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ done: nextDone }),
        }
      );
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
    } catch (e) {
      toast.error(errText(e));
      void loadOrders();
    } finally {
      setBusyKey("");
    }
  }

  async function acceptOrder(order: KitchenOrder) {
    setBusyKey(`status:${order.id}`);
    try {
      const updated = await staffApi<KitchenOrder>(`/api/orders/${order.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "preparing" }),
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (prefs.autoPrintOnAccept) {
        autoPrintedIdsRef.current.add(updated.id);
        await triggerTicketPrint(updated, false);
        toast.success(`${updated.tableLabel} accepted & sent to ${prefs.paperWidth} printer.`);
      } else {
        toast.success(`${updated.tableLabel} accepted.`);
      }
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function moveStatus(order: KitchenOrder, status: "ready" | "served") {
    setBusyKey(`status:${order.id}`);
    try {
      const updated = await staffApi<KitchenOrder>(`/api/orders/${order.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (status === "ready" && prefs.soundEnabled) playKitchenChime("ready");
      toast.success(
        status === "ready"
          ? `${order.tableLabel} marked ready.`
          : `${order.tableLabel} bumped as served.`
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function recallOrder(order: KitchenOrder) {
    setBusyKey(`recall:${order.id}`);
    try {
      const updated = await staffApi<KitchenOrder>(`/api/orders/${order.id}/recall`, {
        method: "POST",
        body: "{}",
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      toast.info(`${order.tableLabel} recalled to ${updated.status}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function manualPrintTicket(order: KitchenOrder) {
    setBusyKey(`print:${order.id}`);
    try {
      autoPrintedIdsRef.current.add(order.id);
      await triggerTicketPrint(order, (order.kitchenPrintCount ?? 0) > 0);
      toast.success(`Printed ${order.tableLabel} (${prefs.paperWidth}).`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function manualPrintReceipt(order: KitchenOrder) {
    setBusyKey(`receipt:${order.id}`);
    try {
      const rec = await staffApi<ThermalReceipt>(`/api/orders/${order.id}/receipt`);
      await printGuestReceipt(rec, { paperWidth: prefs.paperWidth });
      toast.success(`Receipt ${rec.number} sent to ${prefs.paperWidth} printer.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      toast.info("Press F11 (or browser fullscreen) to enter full screen.");
    }
  }

  const clockLabel = new Date(nowMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const initial = restaurantName.trim().charAt(0).toUpperCase() || "N";

  return (
    <div className="kds-root">
      {/* Nibbl Midnight branded command bar */}
      <header className="kds-topbar">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <LinkButton
              href="/dashboard"
              variant="white"
              size="sm"
              leading={<IconArrowLeft size={16} />}
            >
              Dashboard
            </LinkButton>

            <div className="hidden h-6 w-px bg-white/15 sm:block" aria-hidden="true" />

            <div className="flex items-center gap-2.5">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt=""
                  className="h-9 w-9 shrink-0 rounded-[11px] bg-white object-cover"
                />
              ) : (
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-scan font-heading text-[15px] font-bold text-white">
                  {initial}
                </span>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate font-heading text-[17px] font-bold leading-tight text-white">
                    {restaurantName}
                  </h1>
                  <Badge tone={wsLive ? "lime" : "amber"} live={wsLive}>
                    {wsLive ? "Live KDS" : "Syncing"}
                  </Badge>
                </div>
                <p className="font-mono text-[11.5px] text-white/65">
                  {clockLabel} · Avg {avgPrepMin}m · Warn {warnMin}m / Late {lateMin}m
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canStock ? (
              <Button
                size="sm"
                variant={stockAlertCount > 0 ? "danger" : "white"}
                onClick={() => setStockOpen(true)}
                title="86 dishes or adjust daily stock counts"
              >
                86 / Stock{stockAlertCount > 0 ? ` (${stockAlertCount})` : ""}
              </Button>
            ) : null}

            <Button
              size="sm"
              variant={prefs.autoPrintOnAccept ? "lime" : "white"}
              leading={<IconPrinter size={15} />}
              onClick={() => updatePrefs({ ...prefs, autoPrintOnAccept: !prefs.autoPrintOnAccept })}
              title="Toggle automatic 80mm ticket printing when an order is accepted"
            >
              Auto-print {prefs.paperWidth}: {prefs.autoPrintOnAccept ? "ON" : "OFF"}
            </Button>

            <Button
              size="sm"
              variant="white"
              icon
              onClick={() => updatePrefs({ ...prefs, soundEnabled: !prefs.soundEnabled })}
              aria-label={prefs.soundEnabled ? "Mute chimes" : "Enable chimes"}
              title={prefs.soundEnabled ? "Sound chimes ON" : "Sound chimes OFF"}
            >
              {prefs.soundEnabled ? <IconVolume size={17} /> : <IconVolumeOff size={17} />}
            </Button>

            <Button
              size="sm"
              variant="white"
              icon
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? <IconCollapse size={17} /> : <IconExpand size={17} />}
            </Button>

            <Button
              size="sm"
              variant="white"
              icon
              onClick={() => setSettingsOpen(true)}
              aria-label="Kitchen & printer settings"
              title="Kitchen & 80mm printer settings"
            >
              <IconSettings size={17} />
            </Button>

            <div className="ml-1 hidden items-center lg:flex">
              <Logo variant="dark" className="h-6 w-auto opacity-85" />
            </div>
          </div>
        </div>
      </header>

      {/* Filter bar using Nibbl Segmented + Late urgency pill */}
      <div className="kds-bar-sub">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Filter kitchen tickets"
            size="sm"
            value={filter === "late" ? "active" : filter}
            onChange={(val) => setFilter(val as FilterTab)}
            options={[
              { value: "active", label: `Active (${counts.active})` },
              { value: "new", label: `New (${counts.new})` },
              { value: "preparing", label: `Preparing (${counts.preparing})` },
              { value: "ready", label: `Ready (${counts.ready})` },
            ]}
          />
          <Button
            size="sm"
            variant={filter === "late" ? "danger" : counts.late > 0 ? "danger" : "soft"}
            onClick={() => setFilter(filter === "late" ? "active" : "late")}
          >
            Late ({counts.late})
          </Button>
        </div>

        <p className="hidden font-mono text-[12px] text-slate md:block">
          Oldest tickets first · Tap items to check off
        </p>
      </div>

      {/* All-day on-the-fire summary strip */}
      {allDayItems.length > 0 ? (
        <div className="kds-allday" aria-label="Items currently on the fire">
          <span className="label shrink-0 text-scan">On the fire</span>
          {allDayItems.map(([name, qty]) => (
            <span
              key={name}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-midnight px-3 py-1 text-[13px] font-semibold text-white"
            >
              <span className="font-mono font-bold text-lime">{qty}×</span>
              <span>{name}</span>
            </span>
          ))}
        </div>
      ) : null}

      {/* Ticket Grid */}
      <main className="flex-1">
        {loading ? (
          <div className="kds-grid">
            {[1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-[340px] rounded-[24px]" />
            ))}
          </div>
        ) : visibleOrders.length === 0 ? (
          <div className="mx-auto max-w-md px-6 py-20">
            <EmptyState
              icon={<IconKitchen size={28} />}
              title={
                filter === "late"
                  ? "No late tickets"
                  : filter === "ready"
                    ? "No orders waiting at the pass"
                    : "All clear in the kitchen"
              }
            >
              New orders appear here automatically as soon as guests confirm at their table.
            </EmptyState>
          </div>
        ) : (
          <div className="kds-grid">
            {visibleOrders.map((order) => (
              <TicketCard
                key={order.id}
                order={order}
                nowMs={nowMs}
                warnMin={warnMin}
                lateMin={lateMin}
                autoPrintOnAccept={prefs.autoPrintOnAccept}
                canPrepare={can("orders.prepare")}
                canServe={can("orders.serve")}
                busyKey={busyKey}
                onToggleLine={toggleLine}
                onAccept={acceptOrder}
                onMarkReady={(o) => moveStatus(o, "ready")}
                onMarkServed={(o) => moveStatus(o, "served")}
                onRecall={recallOrder}
                onPrintTicket={manualPrintTicket}
                onPrintReceipt={manualPrintReceipt}
              />
            ))}
          </div>
        )}
      </main>

      <KitchenSettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        restaurantName={restaurantName}
        currency={currency}
        warnMin={warnMin}
        lateMin={lateMin}
        canUpdateTimers={can("settings.update") || can("orders.prepare")}
        prefs={prefs}
        onChangePrefs={updatePrefs}
        onSavedTimers={(w, l) => {
          setWarnMin(w);
          setLateMin(l);
        }}
      />

      <KitchenStockSheet
        open={stockOpen}
        onClose={() => setStockOpen(false)}
        onChanged={syncStockAlerts}
      />
    </div>
  );
}
