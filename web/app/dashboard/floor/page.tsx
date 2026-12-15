"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency, useStaff } from "@/components/dash/Shell";
import { FloorCanvas, defaultCoords, type LayoutDraft } from "@/components/floor/FloorCanvas";
import { MoMoPromptSheet, type MoMoTargetOrder } from "@/components/floor/MoMoPromptSheet";
import { PosRegister } from "@/components/floor/PosRegister";
import { TableDetailSheet } from "@/components/floor/TableDetailSheet";
import { TableInspectorPanel } from "@/components/floor/TableInspectorPanel";
import {
  FLOOR_STATE_META,
  type FloorOrder,
  type FloorSnapshot,
  type FloorState,
  type FloorTable,
} from "@/components/floor/types";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  LinkButton,
  Segmented,
  Select,
  Skeleton,
  useMedia,
  useToast,
} from "@/components/ui";
import {
  IconCheck,
  IconEdit,
  IconImage,
  IconKitchen,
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
import "@/components/floor/floor.css";

type Branch = { id: string; name: string };
type StateFilter = "all" | FloorState;
type WorkspaceTab = "floor" | "pos";

export default function FloorPage() {
  const toast = useToast();
  const access = useAccess();
  const { can } = access;
  const profile = useStaff();
  const fallbackCurrency = useCurrency();
  const isCompact = useMedia("(max-width: 1199px)");
  const isMobile = useMedia("(max-width: 767px)");

  const [workspace, setWorkspace] = useState<WorkspaceTab>("floor");
  const [snap, setSnap] = useState<FloorSnapshot | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranch, setSelectedBranch] = useState("");
  const branchId = access.canSeeAllBranches ? selectedBranch : access.branchId;
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [zoneFilter, setZoneFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"map" | "grid">("map");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const [editingLayout, setEditingLayout] = useState(false);
  const [draft, setDraft] = useState<LayoutDraft>({});
  const [savingLayout, setSavingLayout] = useState(false);

  // Pre-selected context when jumping from Floor -> POS Register.
  const [posTableId, setPosTableId] = useState("");
  const [posChannel, setPosChannel] = useState<"dine_in" | "walk_in" | "phone">("walk_in");
  const [momoOrder, setMomoOrder] = useState<MoMoTargetOrder | null>(null);
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    if (isMobile) setViewMode("grid");
  }, [isMobile]);

  const load = useCallback(async () => {
    const q = branchId ? `?branchId=${encodeURIComponent(branchId)}` : "";
    const res = await staffApi<FloorSnapshot>(`/api/floor${q}`);
    setSnap(res);
  }, [branchId]);

  useEffect(() => {
    staffApi<Branch[]>("/api/branches")
      .then((list) => setBranches(list || []))
      .catch(() => setBranches([]));
  }, []);

  useEffect(() => {
    load().catch((e) => toast.error(errText(e)));
    const onLive = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === "orders.changed" || detail?.type === "calls.changed") {
        void load();
      }
    };
    window.addEventListener("nibbl:live", onLive);
    const poll = window.setInterval(() => void load().catch(() => {}), 5000);
    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      window.removeEventListener("nibbl:live", onLive);
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  // Auto-select the most urgent table (calling -> unpaid -> occupied -> first) on desktop first load.
  useEffect(() => {
    if (!snap || selectedTableId || snap.tables.length === 0) return;
    const priority =
      snap.tables.find((t) => t.state === "calling") ||
      snap.tables.find((t) => t.state === "unpaid") ||
      snap.tables.find((t) => t.state === "occupied") ||
      snap.tables[0];
    if (priority) setSelectedTableId(priority.table.id);
  }, [snap, selectedTableId]);

  const currency = snap?.currency || fallbackCurrency;

  const availableZones = useMemo(() => {
    const set = new Set<string>();
    for (const ft of snap?.tables || []) {
      set.add(ft.table.zone || "Main");
    }
    return Array.from(set);
  }, [snap?.tables]);

  const visibleTables = useMemo(() => {
    const list = snap?.tables || [];
    return list.filter((t) => {
      if (stateFilter !== "all" && t.state !== stateFilter) return false;
      if (zoneFilter !== "all" && (t.table.zone || "Main") !== zoneFilter) return false;
      return true;
    });
  }, [snap?.tables, stateFilter, zoneFilter]);

  const selectedTable: FloorTable | null = useMemo(() => {
    if (!selectedTableId || !snap) return null;
    return snap.tables.find((t) => t.table.id === selectedTableId) || null;
  }, [selectedTableId, snap]);

  const roomStats = useMemo(() => {
    if (!snap) return { seated: 0, occupancyPct: 0, totalUnpaid: 0 };
    const seated = snap.counts.occupied + snap.counts.unpaid + snap.counts.calling;
    const occupancyPct = snap.counts.total > 0 ? Math.round((seated / snap.counts.total) * 100) : 0;
    const tableUnpaid = snap.tables.reduce((s, t) => s + t.unpaidTotal, 0);
    const walkInUnpaid = snap.walkInOrders.reduce(
      (s, o) => s + (o.paymentStatus !== "paid" ? o.total : 0),
      0
    );
    return { seated, occupancyPct, totalUnpaid: tableUnpaid + walkInUnpaid };
  }, [snap]);

  function openPos(channel: "dine_in" | "walk_in" | "phone", tableId = "") {
    setPosChannel(channel);
    setPosTableId(tableId);
    setEditingLayout(false);
    setMobileSheetOpen(false);
    setWorkspace("pos");
  }

  function startEditLayout() {
    if (!snap) return;
    const init: LayoutDraft = {};
    snap.tables.forEach((ft, idx) => {
      const hasSaved = (ft.table.floorX ?? 0) > 0 || (ft.table.floorY ?? 0) > 0;
      const def = defaultCoords(idx);
      const shape =
        ft.table.shape === "round" || ft.table.shape === "rect" ? ft.table.shape : "square";
      init[ft.table.id] = {
        floorX: hasSaved ? ft.table.floorX || 0 : def.x,
        floorY: hasSaved ? ft.table.floorY || 0 : def.y,
        shape,
        zone: ft.table.zone || "Main",
      };
    });
    setDraft(init);
    setWorkspace("floor");
    setViewMode("map");
    setEditingLayout(true);
  }

  function autoArrangeDraft() {
    if (!snap) return;
    const next: LayoutDraft = {};
    snap.tables.forEach((ft, idx) => {
      const def = defaultCoords(idx);
      const prev = draft[ft.table.id];
      next[ft.table.id] = {
        floorX: def.x,
        floorY: def.y,
        shape:
          prev?.shape ||
          (ft.table.shape === "round" || ft.table.shape === "rect" ? ft.table.shape : "square"),
        zone: prev?.zone || ft.table.zone || "Main",
      };
    });
    setDraft(next);
  }

  async function saveLayout() {
    setSavingLayout(true);
    try {
      const items = Object.entries(draft).map(([id, pos]) => ({
        id,
        floorX: pos.floorX,
        floorY: pos.floorY,
        shape: pos.shape,
        zone: pos.zone,
      }));
      await staffApi("/api/floor/layout", {
        method: "PUT",
        body: JSON.stringify({ items }),
      });
      await load();
      setEditingLayout(false);
      toast.success("Floor plan layout saved.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSavingLayout(false);
    }
  }

  async function walkInStatus(o: FloorOrder, status: "preparing" | "ready" | "served") {
    setBusyId(`status:${o.id}`);
    try {
      const updated = await staffApi<FloorOrder>(`/api/orders/${o.id}/status`, {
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
      await load();
      toast.success(`${o.number} moved to ${status}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyId("");
    }
  }

  async function walkInPaid(o: FloorOrder) {
    setBusyId(`paid:${o.id}`);
    try {
      await staffApi(`/api/orders/${o.id}/mark-paid`, { method: "POST", body: "{}" });
      await load();
      toast.success(`${o.number} marked paid.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyId("");
    }
  }

  const canCreatePos = can("orders.serve") || can("orders.prepare") || can("orders.payment");

  return (
    <>
      <PageHeader
        eyebrow={
          <Badge tone="green" live className="normal-case tracking-normal">
            Live Service
          </Badge>
        }
        title="Floor & POS"
        description="Run the dining room, move or merge checks, and ring in walk-in or phone orders."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Workspace"
              size="sm"
              value={workspace}
              onChange={(w) => {
                setWorkspace(w as WorkspaceTab);
                if (w === "pos") setEditingLayout(false);
              }}
              options={[
                { value: "floor", label: "Floor Plan" },
                { value: "pos", label: "POS Register" },
              ]}
            />
            <LinkButton
              href="/kitchen"
              variant="dark"
              size="sm"
              leading={<IconKitchen size={16} />}
            >
              Kitchen display
            </LinkButton>
          </div>
        }
      />

      {/* Signature Nibbl Midnight Hero Telemetry Strip */}
      {snap ? (
        <section className="fl-hero mb-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="label text-lime">Dining room live</p>
              <h2 className="mt-1 font-heading text-[24px] font-bold leading-tight tracking-tight">
                {roomStats.seated} of {snap.counts.total}{" "}
                {snap.counts.total === 1 ? "table" : "tables"} active
              </h2>
              <div className="mt-2.5 flex items-center gap-3">
                <div className="h-2 w-40 overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-lime transition-all duration-300"
                    style={{ width: `${roomStats.occupancyPct}%` }}
                  />
                </div>
                <span className="font-mono text-[12px] text-white/75">
                  {roomStats.occupancyPct}% seated
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canCreatePos ? (
                <Button
                  variant="lime"
                  size="sm"
                  leading={<IconPlus size={16} />}
                  onClick={() => openPos("walk_in")}
                >
                  Walk-in / Phone POS
                </Button>
              ) : null}
              {can("tables.update") && workspace === "floor" && snap.tables.length > 0 ? (
                editingLayout ? (
                  <>
                    <Button size="sm" variant="white" onClick={autoArrangeDraft}>
                      Auto-grid
                    </Button>
                    <Button size="sm" variant="white" onClick={() => setEditingLayout(false)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      leading={<IconCheck size={15} />}
                      loading={savingLayout}
                      onClick={saveLayout}
                    >
                      Save layout
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="white"
                    leading={<IconEdit size={15} />}
                    onClick={startEditLayout}
                  >
                    Arrange floor
                  </Button>
                )
              ) : null}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <div className="fl-kpi">
              <p className="label text-white/60">Today&apos;s paid sales</p>
              <p className="money mt-1 font-heading text-[22px] font-bold text-lime">
                {money(snap.todaySales ?? 0, currency)}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-white/65">
                {snap.todayOrders ?? 0} {(snap.todayOrders ?? 0) === 1 ? "order" : "orders"} paid
              </p>
            </div>
            <div className="fl-kpi">
              <p className="label text-white/60">Free tables</p>
              <p className="mt-1 font-heading text-[24px] font-bold">{snap.counts.free}</p>
            </div>
            <div className="fl-kpi">
              <p className="label text-white/60">Open unpaid balance</p>
              <p className="money mt-1 font-heading text-[22px] font-bold text-white">
                {money(roomStats.totalUnpaid, currency)}
              </p>
            </div>
            <div className="fl-kpi">
              <p className="label text-white/60">Calling waiter</p>
              <p
                className={`mt-1 font-heading text-[24px] font-bold ${
                  snap.counts.calling > 0 ? "text-[#fca5a5]" : "text-white"
                }`}
              >
                {snap.counts.calling}
              </p>
            </div>
            <div className="fl-kpi">
              <p className="label text-white/60">Walk-in &amp; phone</p>
              <p className="mt-1 font-heading text-[24px] font-bold">{snap.counts.walkIn}</p>
            </div>
          </div>
        </section>
      ) : (
        <Skeleton className="mb-6 h-[180px] rounded-[28px]" />
      )}

      {/* Workspace View 1: POS Register */}
      {workspace === "pos" ? (
        <PosRegister
          tables={snap?.tables || []}
          currency={currency}
          restaurantName={profile?.restaurant.name}
          initialTableId={posTableId}
          initialChannel={posChannel}
          onCreated={load}
        />
      ) : (
        <>
          {editingLayout ? (
            <Alert tone="info" className="mb-5" title="Arrange floor mode">
              Drag tables onto the blueprint grid. Tap the shape pill (Square / Round / Wide) or
              zone pill (Main / Patio / VIP / Bar) on any table, then tap{" "}
              <strong>Save layout</strong>.
            </Alert>
          ) : null}

          {/* Workspace View 2: Split-Screen Visual Floor Plan + Live Inspector */}
          {snap === null ? (
            <Skeleton className="h-[520px] rounded-[28px]" />
          ) : snap.tables.length === 0 ? (
            <EmptyState
              icon={<IconTables size={26} />}
              title="No tables on the floor yet"
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <LinkButton href="/dashboard/tables" variant="primary">
                    Add tables
                  </LinkButton>
                  {canCreatePos ? (
                    <Button variant="dark" onClick={() => openPos("walk_in")}>
                      Open POS Register
                    </Button>
                  ) : null}
                </div>
              }
            >
              Add tables in Tables to build your visual room plan, or open the POS Register to take
              walk-in and phone orders now.
            </EmptyState>
          ) : (
            <div className="fl-workspace">
              {/* Left: Architectural Room Map Shell */}
              <div className="fl-room-shell">
                <div className="fl-room-head">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ["all", `All (${snap.counts.total})`],
                        ["free", `Free (${snap.counts.free})`],
                        ["occupied", `Occupied (${snap.counts.occupied})`],
                        ["unpaid", `Unpaid (${snap.counts.unpaid})`],
                        ["calling", `Calling (${snap.counts.calling})`],
                      ] as [StateFilter, string][]
                    ).map(([key, label]) => {
                      const active = stateFilter === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setStateFilter(key)}
                          className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                            active
                              ? "bg-midnight text-white"
                              : key === "calling" && snap.counts.calling > 0
                                ? "bg-[#fef2f2] text-[#b91c1c] ring-1 ring-[#dc2626]/30"
                                : key === "unpaid" && snap.counts.unpaid > 0
                                  ? "bg-[#fffbeb] text-[#92400e] ring-1 ring-[#d97706]/30"
                                  : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {availableZones.length > 1 ? (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setZoneFilter("all")}
                          className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                            zoneFilter === "all"
                              ? "bg-scan text-white"
                              : "bg-[rgba(11,31,51,0.05)] text-slate"
                          }`}
                        >
                          All zones
                        </button>
                        {availableZones.map((z) => (
                          <button
                            key={z}
                            type="button"
                            onClick={() => setZoneFilter(z)}
                            className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                              zoneFilter === z
                                ? "bg-scan text-white"
                                : "bg-[rgba(11,31,51,0.05)] text-slate"
                            }`}
                          >
                            {z}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {access.canSeeAllBranches && branches.length > 1 ? (
                      <div className="w-40">
                        <Select
                          value={selectedBranch}
                          onChange={setSelectedBranch}
                          options={[
                            { value: "", label: "All branches" },
                            ...branches.map((b) => ({ value: b.id, label: b.name })),
                          ]}
                        />
                      </div>
                    ) : null}

                    {!editingLayout ? (
                      <Segmented
                        label="Floor view"
                        size="sm"
                        value={viewMode}
                        onChange={setViewMode}
                        options={[
                          { value: "map", label: "Room map" },
                          { value: "grid", label: "Cards" },
                        ]}
                      />
                    ) : null}
                  </div>
                </div>

                {visibleTables.length === 0 ? (
                  <div className="p-10 text-center text-slate">
                    No tables are currently{" "}
                    {stateFilter !== "all"
                      ? FLOOR_STATE_META[stateFilter].label.toLowerCase()
                      : "in this zone"}
                    .
                  </div>
                ) : (
                  <div className={viewMode === "grid" && !editingLayout ? "p-4" : ""}>
                    <FloorCanvas
                      tables={visibleTables}
                      selectedId={selectedTableId}
                      currency={currency}
                      nowMs={nowMs}
                      mode={viewMode}
                      editing={editingLayout}
                      draft={draft}
                      onChangeDraft={setDraft}
                      onSelectTable={(ft) => {
                        setSelectedTableId(ft.table.id);
                        if (isCompact) setMobileSheetOpen(true);
                      }}
                    />
                  </div>
                )}

                <div className="fl-room-foot text-[12px] text-slate">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="fl-legend-dot bg-slate/40" /> Free
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="fl-legend-dot bg-scan" /> Occupied
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="fl-legend-dot bg-[#d97706]" /> Unpaid bill
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="fl-legend-dot bg-[#dc2626]" /> Calling waiter
                    </span>
                  </div>
                  <LinkButton href="/dashboard/tables" variant="link" size="sm">
                    Manage QR cards →
                  </LinkButton>
                </div>
              </div>

              {/* Right (Desktop): Sticky Live Table Inspector */}
              <div className="hidden xl:block">
                <TableInspectorPanel
                  table={selectedTable}
                  allTables={snap.tables}
                  currency={currency}
                  restaurantName={profile?.restaurant.name}
                  onRefresh={load}
                  onNewOrderForTable={(tid) => openPos("dine_in", tid)}
                />
              </div>
            </div>
          )}

          {/* Active Walk-in & Phone Orders Board */}
          <section className="mt-8">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="dash-section-title">Walk-in &amp; phone orders</h2>
                <p className="text-[13.5px] text-slate">
                  Counter takeaway and phone orders flowing straight to the Kitchen Display.
                </p>
              </div>
              {canCreatePos ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="white" onClick={() => openPos("walk_in")}>
                    + Walk-in order
                  </Button>
                  <Button size="sm" variant="soft" onClick={() => openPos("phone")}>
                    + Phone order
                  </Button>
                </div>
              ) : null}
            </div>

            {!snap || snap.walkInOrders.length === 0 ? (
              <p className="rounded-[22px] bg-white px-5 py-5 text-[14px] text-slate shadow-[var(--ui-shadow-1)]">
                No active walk-in or phone orders right now.
              </p>
            ) : (
              <ul className="u-surface dash-list overflow-hidden">
                {snap.walkInOrders.map((o) => (
                  <li
                    key={o.id}
                    className="dash-row flex-col items-stretch gap-3 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="flex shrink-0 items-center -space-x-2">
                        {o.lines.slice(0, 3).map((ln, idx) => (
                          <span
                            key={ln.id || idx}
                            className="grid h-10 w-10 place-items-center overflow-hidden rounded-xl border-2 border-white bg-[#eef2f7] text-slate/45 shadow-sm"
                          >
                            {ln.photoUrl ? (
                              <img
                                src={ln.photoUrl}
                                alt={ln.name}
                                width={40}
                                height={40}
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <IconImage size={15} />
                            )}
                          </span>
                        ))}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[14px] font-bold text-midnight">
                            {o.number}
                          </span>
                          <Badge tone={o.channel === "phone" ? "blue" : "dark"}>
                            {o.channel === "phone" ? "Phone" : "Walk-in"}
                          </Badge>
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
                        <p className="mt-1 text-[13.5px] font-medium text-midnight">
                          {o.tableLabel}
                          {o.guestPhone ? ` · ${o.guestPhone}` : ""}
                          <span className="text-slate"> · {when(o.createdAt)}</span>
                        </p>
                        <p className="truncate text-[13px] text-slate">
                          {o.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className="money mr-1 font-heading text-[16px] font-bold">
                        {money(o.total, currency)}
                      </span>
                      {o.status === "new" && can("orders.prepare") ? (
                        <Button
                          size="sm"
                          variant="primary"
                          loading={busyId === `status:${o.id}`}
                          onClick={() => walkInStatus(o, "preparing")}
                        >
                          Start
                        </Button>
                      ) : null}
                      {o.status === "preparing" && can("orders.prepare") ? (
                        <Button
                          size="sm"
                          variant="lime"
                          loading={busyId === `status:${o.id}`}
                          onClick={() => walkInStatus(o, "ready")}
                        >
                          Ready
                        </Button>
                      ) : null}
                      {o.status === "ready" && can("orders.serve") ? (
                        <Button
                          size="sm"
                          variant="dark"
                          loading={busyId === `status:${o.id}`}
                          onClick={() => walkInStatus(o, "served")}
                        >
                          Picked up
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
                            loading={busyId === `paid:${o.id}`}
                            onClick={() => walkInPaid(o)}
                          >
                            Cash paid
                          </Button>
                        </>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        icon
                        title="Print 80mm ticket"
                        aria-label="Print 80mm ticket"
                        onClick={async () => {
                          const prefs = loadKitchenPrefs();
                          await printKitchenTicket(o, {
                            restaurantName: profile?.restaurant.name,
                            paperWidth: prefs.paperWidth,
                            reprint: (o.kitchenPrintCount ?? 0) > 0,
                            copies: prefs.copies,
                          });
                        }}
                      >
                        <IconPrinter size={16} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon
                        title="Print 80mm receipt"
                        aria-label="Print 80mm receipt"
                        onClick={async () => {
                          const prefs = loadKitchenPrefs();
                          const rec = await staffApi<ThermalReceipt>(`/api/orders/${o.id}/receipt`);
                          await printGuestReceipt(rec, { paperWidth: prefs.paperWidth });
                        }}
                      >
                        <IconReceipt size={16} />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {/* Mobile / Tablet Table Detail Sheet */}
      <TableDetailSheet
        table={isCompact && mobileSheetOpen ? selectedTable : null}
        allTables={snap?.tables || []}
        currency={currency}
        restaurantName={profile?.restaurant.name}
        onClose={() => setMobileSheetOpen(false)}
        onRefresh={load}
        onNewOrderForTable={(tid) => openPos("dine_in", tid)}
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
