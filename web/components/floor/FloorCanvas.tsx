"use client";

import { useRef, useState } from "react";
import { Badge } from "@/components/ui";
import { IconBell, IconClock } from "@/components/ui/icons";
import { money } from "@/lib/format";
import { CALL_REASON_LABEL, FLOOR_STATE_META, type FloorTable } from "./types";

export type LayoutDraft = Record<
  string,
  { floorX: number; floorY: number; shape: "square" | "round" | "rect"; zone: string }
>;

export const FLOOR_ZONES = ["Main", "Patio", "VIP", "Bar"];

export function defaultCoords(index: number): { x: number; y: number } {
  const cols = 4;
  const col = index % cols;
  const row = Math.floor(index / cols);
  return {
    x: Math.min(78, 4 + col * 23),
    y: Math.min(78, 5 + row * 26),
  };
}

function tableOrderPhotos(ft: FloorTable, limit = 3): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const o of ft.orders) {
    for (const ln of o.lines) {
      if (ln.photoUrl && !seen.has(ln.photoUrl)) {
        seen.add(ln.photoUrl);
        out.push(ln.photoUrl);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

function tableWaitMinutes(ft: FloorTable, nowMs: number): number | null {
  if (!ft.orders.length) return null;
  let oldest = Number.POSITIVE_INFINITY;
  for (const o of ft.orders) {
    const t = Date.parse(o.createdAt);
    if (Number.isFinite(t) && t < oldest) oldest = t;
  }
  if (!Number.isFinite(oldest)) return null;
  return Math.max(0, Math.floor((nowMs - oldest) / 60000));
}

/** Renders physical chair capsules around a top-down table silhouette based on seat count. */
function TableChairs({ seats, shape }: { seats: number; shape: "square" | "round" | "rect" }) {
  const count = Math.max(2, Math.min(8, seats || 4));
  if (shape === "round") {
    return (
      <>
        {Array.from({ length: count }).map((_, i) => {
          const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
          const x = 50 + Math.cos(angle) * 52;
          const y = 50 + Math.sin(angle) * 52;
          const deg = (angle * 180) / Math.PI + 90;
          return (
            <span
              key={i}
              aria-hidden="true"
              className="fl-chair"
              style={{
                width: 24,
                height: 6,
                left: `${x}%`,
                top: `${y}%`,
                transform: `translate(-50%, -50%) rotate(${deg}deg)`,
              }}
            />
          );
        })}
      </>
    );
  }

  // Square / Rect tables: distribute chairs evenly on top & bottom (plus sides when >= 4).
  const topCount = shape === "rect" ? Math.ceil((count - 2) / 2) : Math.ceil(count / 2);
  const botCount = shape === "rect" ? Math.floor((count - 2) / 2) : Math.floor(count / 2);
  const sideChairs = shape === "rect" && count >= 4;

  return (
    <>
      {Array.from({ length: Math.max(1, topCount) }).map((_, i, arr) => (
        <span
          key={`t-${i}`}
          aria-hidden="true"
          className="fl-chair"
          style={{
            width: 26,
            height: 6,
            top: 3,
            left: `${((i + 1) / (arr.length + 1)) * 100}%`,
            transform: "translateX(-50%)",
          }}
        />
      ))}
      {Array.from({ length: Math.max(1, botCount) }).map((_, i, arr) => (
        <span
          key={`b-${i}`}
          aria-hidden="true"
          className="fl-chair"
          style={{
            width: 26,
            height: 6,
            bottom: 3,
            left: `${((i + 1) / (arr.length + 1)) * 100}%`,
            transform: "translateX(-50%)",
          }}
        />
      ))}
      {sideChairs ? (
        <>
          <span
            aria-hidden="true"
            className="fl-chair"
            style={{ width: 6, height: 26, left: 3, top: "50%", transform: "translateY(-50%)" }}
          />
          <span
            aria-hidden="true"
            className="fl-chair"
            style={{ width: 6, height: 26, right: 3, top: "50%", transform: "translateY(-50%)" }}
          />
        </>
      ) : null}
    </>
  );
}

type Props = {
  tables: FloorTable[];
  selectedId: string | null;
  currency: string;
  nowMs: number;
  mode: "map" | "grid";
  editing: boolean;
  draft: LayoutDraft;
  onChangeDraft: (next: LayoutDraft) => void;
  onSelectTable: (ft: FloorTable) => void;
};

export function FloorCanvas({
  tables,
  selectedId,
  currency,
  nowMs,
  mode,
  editing,
  draft,
  onChangeDraft,
  onSelectTable,
}: Props) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  function coordsFor(ft: FloorTable, index: number) {
    const d = draft[ft.table.id];
    if (d) return { x: d.floorX, y: d.floorY, shape: d.shape, zone: d.zone };
    const hasSaved = (ft.table.floorX ?? 0) > 0 || (ft.table.floorY ?? 0) > 0;
    const fallback = defaultCoords(index);
    const shape =
      ft.table.shape === "round" || ft.table.shape === "rect" ? ft.table.shape : "square";
    return {
      x: hasSaved ? ft.table.floorX || 0 : fallback.x,
      y: hasSaved ? ft.table.floorY || 0 : fallback.y,
      shape: shape as "square" | "round" | "rect",
      zone: ft.table.zone || "Main",
    };
  }

  function startDrag(e: React.PointerEvent<HTMLDivElement>, ft: FloorTable, idx: number) {
    if (!editing || !canvasRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = canvasRef.current.getBoundingClientRect();
    const cur = coordsFor(ft, idx);
    const px = (cur.x / 100) * rect.width;
    const py = (cur.y / 100) * rect.height;
    dragOffsetRef.current = {
      dx: e.clientX - rect.left - px,
      dy: e.clientY - rect.top - py,
    };
    setDraggingId(ft.table.id);
  }

  function moveDrag(e: React.PointerEvent<HTMLDivElement>, ft: FloorTable, idx: number) {
    if (!editing || draggingId !== ft.table.id || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const rawX = e.clientX - rect.left - dragOffsetRef.current.dx;
    const rawY = e.clientY - rect.top - dragOffsetRef.current.dy;
    // Snap to 2% architectural increments for crisp alignment.
    const snap = (v: number, hi: number) => Math.max(2, Math.min(hi, Math.round(v / 2) * 2));
    const pctX = snap((rawX / rect.width) * 100, 78);
    const pctY = snap((rawY / rect.height) * 100, 78);
    const cur = coordsFor(ft, idx);
    onChangeDraft({
      ...draft,
      [ft.table.id]: {
        floorX: pctX,
        floorY: pctY,
        shape: cur.shape,
        zone: cur.zone,
      },
    });
  }

  function cycleShape(ft: FloorTable, idx: number) {
    const cur = coordsFor(ft, idx);
    const order: ("square" | "round" | "rect")[] = ["square", "round", "rect"];
    const nextShape = order[(order.indexOf(cur.shape) + 1) % order.length];
    onChangeDraft({
      ...draft,
      [ft.table.id]: {
        floorX: cur.x,
        floorY: cur.y,
        shape: nextShape,
        zone: cur.zone,
      },
    });
  }

  function cycleZone(ft: FloorTable, idx: number) {
    const cur = coordsFor(ft, idx);
    const curIdx = FLOOR_ZONES.indexOf(cur.zone);
    const nextZone = FLOOR_ZONES[(curIdx + 1) % FLOOR_ZONES.length];
    onChangeDraft({
      ...draft,
      [ft.table.id]: {
        floorX: cur.x,
        floorY: cur.y,
        shape: cur.shape,
        zone: nextZone,
      },
    });
  }

  if (mode === "grid" && !editing) {
    return (
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((ft) => {
          const meta = FLOOR_STATE_META[ft.state];
          const firstCall = ft.calls[0];
          const waitMin = tableWaitMinutes(ft, nowMs);
          const photos = tableOrderPhotos(ft, 4);
          const isDark = ft.state === "occupied" || ft.state === "calling";
          const isSelected = selectedId === ft.table.id;

          return (
            <button
              key={ft.table.id}
              type="button"
              className="fl-grid-card"
              data-state={ft.state}
              data-selected={isSelected ? "true" : undefined}
              onClick={() => onSelectTable(ft)}
            >
              <div className="flex w-full items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-heading text-[22px] font-bold leading-tight tracking-tight">
                    {ft.table.label}
                  </p>
                  <p className={`mt-0.5 text-[12.5px] ${isDark ? "text-white/70" : "text-slate"}`}>
                    {ft.table.seats || 4} seats
                    {ft.table.zone ? ` · ${ft.table.zone}` : ""}
                    {ft.guestName ? ` · ${ft.guestName}` : ""}
                  </p>
                </div>
                <Badge
                  tone={ft.state === "occupied" ? "lime" : meta.tone}
                  dot
                  live={ft.state === "calling"}
                >
                  {meta.label}
                </Badge>
              </div>

              {photos.length > 0 ? (
                <div className="flex w-full items-center gap-2">
                  <div className="flex items-center -space-x-2">
                    {photos.map((u, idx) => (
                      <img
                        key={`${u}-${idx}`}
                        src={u}
                        alt=""
                        width={30}
                        height={30}
                        loading="lazy"
                        className={`h-[30px] w-[30px] rounded-full border-2 object-cover ${
                          isDark ? "border-midnight" : "border-white"
                        }`}
                      />
                    ))}
                  </div>
                  <span
                    className={`truncate text-[12px] font-medium ${
                      isDark ? "text-white/75" : "text-slate"
                    }`}
                  >
                    {ft.orders
                      .flatMap((o) => o.lines)
                      .slice(0, 2)
                      .map((l) => `${l.qty}× ${l.name}`)
                      .join(", ")}
                  </span>
                </div>
              ) : null}

              <div
                className={`flex w-full flex-wrap items-center justify-between gap-2 border-t pt-3 text-[13px] ${
                  isDark ? "border-white/12" : "border-[rgba(11,31,51,0.08)]"
                }`}
              >
                {firstCall ? (
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#fecaca]">
                    <IconBell size={14} />
                    {CALL_REASON_LABEL[firstCall.reason] || firstCall.reason}
                  </span>
                ) : ft.unpaidTotal > 0 ? (
                  <span className="money font-bold text-[#92400e]">
                    Unpaid {money(ft.unpaidTotal, currency)}
                  </span>
                ) : ft.activeCount > 0 ? (
                  <span className="font-semibold text-lime">
                    {ft.activeCount} active {ft.activeCount === 1 ? "order" : "orders"}
                  </span>
                ) : (
                  <span className="text-slate">Ready to seat</span>
                )}

                {waitMin !== null ? (
                  <span
                    className={`inline-flex items-center gap-1 font-mono text-[12px] ${
                      isDark ? "text-white/75" : "text-slate"
                    }`}
                  >
                    <IconClock size={12} />
                    {waitMin}m
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    );
  }

  const rowsNeeded = Math.max(4, Math.ceil(tables.length / 4));
  const minHeight = Math.max(560, rowsNeeded * 165);

  return (
    <div
      ref={canvasRef}
      className="fl-canvas"
      data-editing={editing ? "true" : undefined}
      style={{ minHeight }}
    >
      {tables.map((ft, idx) => {
        const { x, y, shape, zone } = coordsFor(ft, idx);
        const meta = FLOOR_STATE_META[ft.state];
        const firstCall = ft.calls[0];
        const waitMin = tableWaitMinutes(ft, nowMs);
        const photos = tableOrderPhotos(ft, 3);
        const isDark = ft.state === "occupied" || ft.state === "calling";
        const isSelected = selectedId === ft.table.id;
        const width = shape === "rect" ? 196 : 154;
        const height = shape === "round" ? 154 : 138;

        return (
          <div
            key={ft.table.id}
            role="button"
            tabIndex={0}
            className="fl-seat-wrap"
            data-state={ft.state}
            data-shape={shape}
            data-selected={isSelected ? "true" : undefined}
            data-editing={editing ? "true" : undefined}
            data-dragging={draggingId === ft.table.id ? "true" : undefined}
            style={{
              left: `${x}%`,
              top: `${y}%`,
              width,
              height,
            }}
            onPointerDown={(e) => startDrag(e, ft, idx)}
            onPointerMove={(e) => moveDrag(e, ft, idx)}
            onPointerUp={() => setDraggingId(null)}
            onClick={() => {
              if (!editing) onSelectTable(ft);
            }}
            onKeyDown={(e) => {
              if (!editing && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                onSelectTable(ft);
              }
            }}
          >
            <TableChairs seats={ft.table.seats || 4} shape={shape} />

            <div className="fl-table-body">
              <p className="max-w-full truncate font-heading text-[16px] font-bold leading-tight">
                {ft.table.label}
              </p>
              <p className={`mt-0.5 text-[11px] ${isDark ? "text-white/70" : "text-slate"}`}>
                {ft.table.seats || 4} seats
                {waitMin !== null && !editing ? ` · ${waitMin}m` : ""}
              </p>

              {editing ? (
                <div className="mt-2 flex flex-wrap justify-center gap-1">
                  <button
                    type="button"
                    className="rounded-full bg-midnight px-2 py-0.5 text-[10px] font-bold text-white"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      cycleShape(ft, idx);
                    }}
                  >
                    {shape === "round" ? "Round" : shape === "rect" ? "Wide" : "Square"}
                  </button>
                  <button
                    type="button"
                    className="rounded-full bg-scan/15 px-2 py-0.5 text-[10px] font-bold text-scan"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      cycleZone(ft, idx);
                    }}
                  >
                    {zone}
                  </button>
                </div>
              ) : (
                <div className="mt-1.5 flex flex-col items-center gap-1">
                  {photos.length > 0 ? (
                    <div className="flex items-center -space-x-1.5" aria-hidden="true">
                      {photos.map((u, i) => (
                        <img
                          key={`${u}-${i}`}
                          src={u}
                          alt=""
                          width={22}
                          height={22}
                          loading="lazy"
                          className={`h-[22px] w-[22px] rounded-full border-[1.5px] object-cover ${
                            isDark ? "border-midnight" : "border-white"
                          }`}
                        />
                      ))}
                    </div>
                  ) : null}
                  <Badge
                    tone={ft.state === "occupied" ? "lime" : meta.tone}
                    live={ft.state === "calling"}
                  >
                    {firstCall
                      ? CALL_REASON_LABEL[firstCall.reason] || "Calling"
                      : ft.unpaidTotal > 0
                        ? money(ft.unpaidTotal, currency)
                        : meta.label}
                  </Badge>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
