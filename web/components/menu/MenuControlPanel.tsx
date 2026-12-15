"use client";

import { useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  Sheet,
  Switch,
  TimePicker,
  useToast,
} from "@/components/ui";
import { IconCheck, IconClock, IconPlus, IconX } from "@/components/ui/icons";

export type MenuSchedule = {
  id: string;
  name: string;
  startMin: number;
  endMin: number;
  days: number[];
  active: boolean;
};

export type StockResetSchedule = {
  enabled: boolean;
  timeMin: number;
  days: number[];
  lastResetDate?: string;
};

export type NextScheduleInfo = {
  id: string;
  name: string;
  startsAt: string;
};

export type MenuControlState = {
  schedules: MenuSchedule[];
  stockReset: StockResetSchedule;
  showSoldOut: boolean;
  timezone: string;
  eval: {
    active: MenuSchedule[];
    servingLabel: string;
    next?: NextScheduleInfo;
    timezone: string;
  };
};

export const DAYS_OF_WEEK = [
  { value: 1, short: "Mon" },
  { value: 2, short: "Tue" },
  { value: 3, short: "Wed" },
  { value: 4, short: "Thu" },
  { value: 5, short: "Fri" },
  { value: 6, short: "Sat" },
  { value: 0, short: "Sun" },
];

export function minToHHMM(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function hhmmToMin(hhmm: string): number {
  const [hStr, mStr] = (hhmm || "00:00").split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

export function formatMin12h(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return mm === 0 ? `${h12} ${suffix}` : `${h12}:${String(mm).padStart(2, "0")} ${suffix}`;
}

export function formatDaysShort(days?: number[]): string {
  if (!days || days.length === 0 || days.length === 7) return "Every day";
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.join(",") === "1,2,3,4,5") return "Weekdays";
  if (sorted.join(",") === "0,6") return "Weekends";
  return DAYS_OF_WEEK.filter((d) => sorted.includes(d.value))
    .map((d) => d.short)
    .join(", ");
}

const PRESETS: Omit<MenuSchedule, "id">[] = [
  { name: "Breakfast", startMin: 7 * 60, endMin: 11 * 60, days: [], active: true },
  { name: "Lunch", startMin: 11 * 60, endMin: 16 * 60, days: [], active: true },
  { name: "Dinner", startMin: 16 * 60, endMin: 23 * 60, days: [], active: true },
  { name: "Weekend Brunch", startMin: 9 * 60, endMin: 14 * 60, days: [0, 6], active: true },
];

export function MenuControlPanel({
  control,
  canEdit,
  canResetStock,
  trackedCount,
  lowStockCount,
  soldOutCount,
  previewMode,
  onPreviewChange,
  onUpdated,
  onStockReset,
}: {
  control: MenuControlState | null;
  canEdit: boolean;
  canResetStock: boolean;
  trackedCount: number;
  lowStockCount: number;
  soldOutCount: number;
  previewMode: string; // "all" | "now" | scheduleId
  onPreviewChange: (mode: string) => void;
  onUpdated: (next: MenuControlState) => void;
  onStockReset: () => Promise<void>;
}) {
  const toast = useToast();
  const [sheet, setSheet] = useState<"schedules" | "stock" | null>(null);
  const [draftSchedules, setDraftSchedules] = useState<MenuSchedule[]>([]);
  const [draftReset, setDraftReset] = useState<StockResetSchedule>({
    enabled: false,
    timeMin: 5 * 60,
    days: [],
  });
  const [draftShowSoldOut, setDraftShowSoldOut] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  function openSchedules() {
    setDraftSchedules(control?.schedules ? control.schedules.map((s) => ({ ...s })) : []);
    setDraftReset(control?.stockReset || { enabled: false, timeMin: 5 * 60, days: [] });
    setDraftShowSoldOut(Boolean(control?.showSoldOut));
    setErr("");
    setSheet("schedules");
  }

  function openStock() {
    setDraftSchedules(control?.schedules ? control.schedules.map((s) => ({ ...s })) : []);
    setDraftReset(control?.stockReset || { enabled: false, timeMin: 5 * 60, days: [] });
    setDraftShowSoldOut(Boolean(control?.showSoldOut));
    setErr("");
    setSheet("stock");
  }

  function addPreset(preset: Omit<MenuSchedule, "id">) {
    setDraftSchedules((prev) => [
      ...prev,
      {
        ...preset,
        id: `tmp_${Math.random().toString(36).slice(2, 9)}`,
      },
    ]);
  }

  function addCustom() {
    setDraftSchedules((prev) => [
      ...prev,
      {
        id: `tmp_${Math.random().toString(36).slice(2, 9)}`,
        name: "",
        startMin: 12 * 60,
        endMin: 15 * 60,
        days: [],
        active: true,
      },
    ]);
  }

  function updateSchedule(idx: number, patch: Partial<MenuSchedule>) {
    setDraftSchedules((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  }

  function toggleScheduleDay(idx: number, day: number) {
    setDraftSchedules((prev) =>
      prev.map((s, i) => {
        if (i !== idx) return s;
        const has = s.days.includes(day);
        return {
          ...s,
          days: has ? s.days.filter((d) => d !== day) : [...s.days, day].sort((a, b) => a - b),
        };
      })
    );
  }

  function toggleResetDay(day: number) {
    setDraftReset((prev) => {
      const has = prev.days.includes(day);
      return {
        ...prev,
        days: has ? prev.days.filter((d) => d !== day) : [...prev.days, day].sort((a, b) => a - b),
      };
    });
  }

  async function saveControl(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    for (const sc of draftSchedules) {
      if (!sc.name.trim()) {
        setErr("Give every schedule a name (like Breakfast or Lunch).");
        return;
      }
    }
    setBusy("save");
    try {
      const payload = {
        schedules: draftSchedules.map((s) => ({
          ...s,
          id: s.id.startsWith("tmp_") ? "" : s.id,
          name: s.name.trim(),
        })),
        stockReset: draftReset,
        showSoldOut: draftShowSoldOut,
      };
      const updated = await staffApi<MenuControlState>("/api/menu/control", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      onUpdated(updated);
      setSheet(null);
      toast.success(
        sheet === "schedules"
          ? "Menu schedules saved. Guest menus switch automatically."
          : "Daily stock reset and guest display saved."
      );
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy("");
    }
  }

  async function handleResetNow() {
    setBusy("reset");
    try {
      const res = await staffApi<{ ok: boolean; resetCount: number }>("/api/menu/stock/reset", {
        method: "POST",
        body: "{}",
      });
      await onStockReset();
      toast.success(
        res.resetCount > 0
          ? `Reset stock for ${res.resetCount} ${res.resetCount === 1 ? "dish" : "dishes"}.`
          : "No dishes are tracking daily stock yet."
      );
    } catch (ex) {
      toast.error(errText(ex));
    } finally {
      setBusy("");
    }
  }

  const schedules = control?.schedules || [];
  const activeSchedules = control?.eval?.active || [];
  const servingLabel = control?.eval?.servingLabel || "";
  const nextSchedule = control?.eval?.next;
  const reset = control?.stockReset;

  return (
    <>
      {/* Nibbl Midnight Menu Control Hero */}
      <section className="relative mb-6 overflow-hidden rounded-[24px] bg-midnight p-5 text-white shadow-[0_14px_34px_rgba(11,31,51,0.16)] sm:p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-[radial-gradient(circle,rgba(46,91,255,0.42),transparent_68%)]"
        />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-lime px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-midnight">
                <span className="h-1.5 w-1.5 rounded-full bg-midnight" />
                {servingLabel || (schedules.length > 0 ? "Between shifts" : "All-day menu")}
              </span>
              {nextSchedule ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[12px] font-medium text-white/85">
                  <IconClock size={12} />
                  Next: {nextSchedule.name} at {nextSchedule.startsAt}
                </span>
              ) : null}
              {control?.timezone ? (
                <span className="font-mono text-[11px] text-white/55">{control.timezone}</span>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-white/80">
              <span>
                <strong className="font-mono text-white">{schedules.length}</strong>{" "}
                {schedules.length === 1 ? "schedule" : "schedules"}
              </span>
              <span>
                <strong className="font-mono text-white">{trackedCount}</strong> stock-tracked{" "}
                {trackedCount === 1 ? "dish" : "dishes"}
              </span>
              {lowStockCount > 0 ? (
                <span className="text-[#fbbf24]">
                  <strong className="font-mono">{lowStockCount}</strong> low stock
                </span>
              ) : null}
              {soldOutCount > 0 ? (
                <span className="text-[#ff857d]">
                  <strong className="font-mono">{soldOutCount}</strong> sold out
                  {!control?.showSoldOut ? " (hidden from guests)" : ""}
                </span>
              ) : null}
              <span className="text-white/65">
                {reset?.enabled
                  ? `Auto-reset at ${formatMin12h(reset.timeMin)} (${formatDaysShort(reset.days)})`
                  : "Auto stock reset off"}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEdit ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="white"
                  leading={<IconClock size={15} />}
                  onClick={openSchedules}
                >
                  Meal schedules
                </Button>
                <Button type="button" size="sm" variant="white" onClick={openStock}>
                  Stock reset &amp; display
                </Button>
              </>
            ) : null}
            {canResetStock && trackedCount > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="lime"
                loading={busy === "reset"}
                onClick={handleResetNow}
              >
                Reset all stock
              </Button>
            ) : null}
          </div>
        </div>

        {/* Preview as… schedule switcher */}
        <div className="relative mt-4 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3.5">
          <span className="mr-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-white/55">
            Preview as:
          </span>
          {[
            { id: "all", label: "All dishes" },
            {
              id: "now",
              label:
                activeSchedules.length > 0
                  ? `Now (${activeSchedules.map((s) => s.name).join(" & ")})`
                  : "Guest view now",
            },
            ...schedules.map((sc) => ({
              id: sc.id,
              label: `${sc.name} (${formatMin12h(sc.startMin)}–${formatMin12h(sc.endMin)})`,
            })),
          ].map((opt) => {
            const active = previewMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onPreviewChange(opt.id)}
                className={`rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                  active
                    ? "bg-lime text-midnight shadow-sm"
                    : "bg-white/10 text-white/80 hover:bg-white/20 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Meal Schedules Sheet */}
      <Sheet
        open={sheet === "schedules"}
        onClose={() => setSheet(null)}
        title="Meal schedules"
        description="Switch breakfast, lunch, and dinner menus automatically on your restaurant's local clock."
      >
        <form onSubmit={saveControl} className="grid gap-5 pb-2" noValidate>
          {err ? <Alert tone="error">{err}</Alert> : null}

          <div>
            <p className="u-label mb-2">Quick presets</p>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => {
                const exists = draftSchedules.some(
                  (s) => s.name.trim().toLowerCase() === p.name.toLowerCase()
                );
                return (
                  <Button
                    key={p.name}
                    type="button"
                    size="sm"
                    variant={exists ? "ghost" : "soft"}
                    disabled={exists}
                    leading={<IconPlus size={14} />}
                    onClick={() => addPreset(p)}
                  >
                    {p.name} ({formatMin12h(p.startMin)}–{formatMin12h(p.endMin)})
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3">
            {draftSchedules.length === 0 ? (
              <div className="rounded-[20px] border-2 border-dashed border-[rgba(11,31,51,0.1)] p-5 text-center text-sm text-slate">
                No schedules yet — every category is served all day. Add Breakfast, Lunch, or Dinner
                above, or create a custom window.
              </div>
            ) : (
              draftSchedules.map((sc, idx) => (
                <div
                  key={sc.id}
                  className="grid gap-3 rounded-[20px] bg-[rgba(11,31,51,0.035)] p-4"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      value={sc.name}
                      onChange={(e) => updateSchedule(idx, { name: e.target.value })}
                      placeholder="e.g. Breakfast, Lunch, Late Night"
                      maxLength={40}
                      wrapClassName="flex-1"
                    />
                    <Switch
                      label={<span className="text-xs font-semibold">Active</span>}
                      checked={sc.active}
                      onChange={(active) => updateSchedule(idx, { active })}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon
                      aria-label="Remove schedule"
                      onClick={() => setDraftSchedules((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <IconX size={16} />
                    </Button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Starts">
                      <TimePicker
                        value={minToHHMM(sc.startMin)}
                        onChange={(v) => updateSchedule(idx, { startMin: hhmmToMin(v) })}
                        sheetTitle={`${sc.name || "Schedule"} start`}
                      />
                    </Field>
                    <Field label="Ends">
                      <TimePicker
                        value={minToHHMM(sc.endMin)}
                        onChange={(v) => updateSchedule(idx, { endMin: hhmmToMin(v) })}
                        sheetTitle={`${sc.name || "Schedule"} end`}
                      />
                    </Field>
                  </div>

                  {sc.endMin < sc.startMin ? (
                    <p className="text-[12px] font-medium text-blue">
                      Overnight window: serves from {formatMin12h(sc.startMin)} until{" "}
                      {formatMin12h(sc.endMin)} the next morning.
                    </p>
                  ) : null}

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-slate">Days served</span>
                      <span className="text-[11px] font-medium text-slate">
                        {formatDaysShort(sc.days)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {DAYS_OF_WEEK.map((d) => {
                        const selected = sc.days.length === 0 || sc.days.includes(d.value);
                        const explicit = sc.days.includes(d.value);
                        return (
                          <button
                            key={d.value}
                            type="button"
                            onClick={() => toggleScheduleDay(idx, d.value)}
                            className={`rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                              explicit
                                ? "bg-midnight text-white"
                                : selected
                                  ? "bg-white text-midnight shadow-[inset_0_0_0_1px_rgba(11,31,51,0.14)]"
                                  : "bg-transparent text-slate/60 hover:bg-white/60"
                            }`}
                          >
                            {d.short}
                          </button>
                        );
                      })}
                      {sc.days.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => updateSchedule(idx, { days: [] })}
                          className="rounded-full px-2.5 py-1 text-[12px] font-semibold text-blue hover:bg-blue/10"
                        >
                          Every day
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <Button
            type="button"
            variant="soft"
            size="sm"
            leading={<IconPlus size={15} />}
            onClick={addCustom}
          >
            Add custom schedule
          </Button>

          <Button
            type="submit"
            size="lg"
            block
            loading={busy === "save"}
            leading={<IconCheck size={18} />}
          >
            Save meal schedules
          </Button>
        </form>
      </Sheet>

      {/* Daily Stock Reset & Guest Display Sheet */}
      <Sheet
        open={sheet === "stock"}
        onClose={() => setSheet(null)}
        title="Daily stock & guest display"
        description="Reset every stock-tracked dish automatically and choose how sold-out dishes appear to guests."
      >
        <form onSubmit={saveControl} className="grid gap-5 pb-2" noValidate>
          {err ? <Alert tone="error">{err}</Alert> : null}

          <Switch
            card
            label="Automatic daily stock reset"
            description="Resets all stock-tracked dishes back to their daily par and brings sold-out items back online."
            checked={draftReset.enabled}
            onChange={(enabled) => setDraftReset((prev) => ({ ...prev, enabled }))}
          />

          {draftReset.enabled ? (
            <div className="grid gap-4 rounded-[20px] bg-[rgba(11,31,51,0.035)] p-4">
              <Field
                label="Reset time"
                hint={`Runs once per day in ${control?.timezone || "your restaurant's local time"}.`}
              >
                <TimePicker
                  value={minToHHMM(draftReset.timeMin)}
                  onChange={(v) => setDraftReset((prev) => ({ ...prev, timeMin: hhmmToMin(v) }))}
                  sheetTitle="Daily stock reset time"
                />
              </Field>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-slate">Reset days</span>
                  <span className="text-[11px] font-medium text-slate">
                    {formatDaysShort(draftReset.days)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {DAYS_OF_WEEK.map((d) => {
                    const explicit = draftReset.days.includes(d.value);
                    const all = draftReset.days.length === 0;
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => toggleResetDay(d.value)}
                        className={`rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                          explicit
                            ? "bg-midnight text-white"
                            : all
                              ? "bg-white text-midnight shadow-[inset_0_0_0_1px_rgba(11,31,51,0.14)]"
                              : "bg-transparent text-slate/60 hover:bg-white/60"
                        }`}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                  {draftReset.days.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setDraftReset((prev) => ({ ...prev, days: [] }))}
                      className="rounded-full px-2.5 py-1 text-[12px] font-semibold text-blue hover:bg-blue/10"
                    >
                      Every day
                    </button>
                  ) : null}
                </div>
              </div>
              {reset?.lastResetDate ? (
                <div className="flex items-center gap-2 text-[12px] text-slate">
                  <Badge tone="green">Last auto-reset</Badge>
                  <span className="font-mono">{reset.lastResetDate}</span>
                </div>
              ) : null}
            </div>
          ) : null}

          <Switch
            card
            label="Hide sold-out dishes from guests"
            description="When enabled, sold-out dishes disappear automatically from the guest menu until restocked."
            checked={!draftShowSoldOut}
            onChange={(hide) => setDraftShowSoldOut(!hide)}
          />

          <div className="flex flex-col gap-2.5 border-t border-[rgba(11,31,51,0.08)] pt-4">
            <Button
              type="submit"
              size="lg"
              block
              loading={busy === "save"}
              leading={<IconCheck size={18} />}
            >
              Save settings
            </Button>
            {canResetStock && trackedCount > 0 ? (
              <Button
                type="button"
                size="md"
                variant="soft"
                block
                loading={busy === "reset"}
                onClick={handleResetNow}
              >
                Reset all {trackedCount} tracked dishes right now
              </Button>
            ) : null}
          </div>
        </form>
      </Sheet>
    </>
  );
}
