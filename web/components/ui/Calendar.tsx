"use client";

import { useMemo, useRef, useState } from "react";
import { Button } from "./Button";
import { useField } from "./Field";
import { IconCalendar, IconChevronLeft, IconChevronRight, IconX } from "./icons";
import { Sheet, useMedia } from "./Overlay";
import { Popover } from "./Select";
import { TimePicker } from "./TimePicker";

export type DateRange = {
  from: Date | null;
  to: Date | null;
};

export type DatePreset = {
  label: string;
  date: () => Date;
};

export type RangePreset = {
  label: string;
  range: () => { from: Date; to: Date };
};

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function sameDay(a: Date | null | undefined, b: Date | null | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatShortDate(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function formatCompactRange(from: Date | null, to: Date | null): string {
  if (!from && !to) return "Choose dates";
  if (from && !to) return `${formatShortDate(from)} – …`;
  if (!from && to) return `… – ${formatShortDate(to)}`;
  const sameYear = from!.getFullYear() === to!.getFullYear();
  const f = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(from!);
  const t = formatShortDate(to!);
  return `${f} – ${t}`;
}

export const DEFAULT_RANGE_PRESETS: RangePreset[] = [
  {
    label: "Last 7 days",
    range: () => {
      const to = startOfDay(new Date());
      const from = new Date(to);
      from.setDate(from.getDate() - 6);
      return { from, to };
    },
  },
  {
    label: "Last 30 days",
    range: () => {
      const to = startOfDay(new Date());
      const from = new Date(to);
      from.setDate(from.getDate() - 29);
      return { from, to };
    },
  },
  {
    label: "Last 90 days",
    range: () => {
      const to = startOfDay(new Date());
      const from = new Date(to);
      from.setDate(from.getDate() - 89);
      return { from, to };
    },
  },
  {
    label: "This month",
    range: () => {
      const to = startOfDay(new Date());
      const from = new Date(to.getFullYear(), to.getMonth(), 1);
      return { from, to };
    },
  },
];

function buildMonthCells(year: number, month: number): Array<{ date: Date; outside: boolean }> {
  const first = new Date(year, month, 1);
  // Monday = 0 .. Sunday = 6
  const lead = (first.getDay() + 6) % 7;
  const cells: Array<{ date: Date; outside: boolean }> = [];
  const start = new Date(year, month, 1 - lead);
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    cells.push({ date: d, outside: d.getMonth() !== month });
  }
  return cells;
}

export function Calendar({
  mode = "single",
  value,
  onSelect,
  range,
  onSelectRange,
  minDate,
  maxDate,
  showTime,
  timeValue,
  onTimeChange,
  presets,
  rangePresets,
  onDone,
}: {
  mode?: "single" | "range";
  value?: Date | null;
  onSelect?: (d: Date) => void;
  range?: DateRange;
  onSelectRange?: (r: DateRange) => void;
  minDate?: Date;
  maxDate?: Date;
  showTime?: boolean;
  timeValue?: string;
  onTimeChange?: (hhmm: string) => void;
  presets?: DatePreset[];
  rangePresets?: RangePreset[];
  onDone?: () => void;
}) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const anchor = (mode === "range" ? range?.to || range?.from : value) || today;
  const [view, setView] = useState({ year: anchor.getFullYear(), month: anchor.getMonth() });
  const minDay = minDate ? startOfDay(minDate) : null;
  const maxDay = maxDate ? startOfDay(maxDate) : null;

  const cells = useMemo(() => buildMonthCells(view.year, view.month), [view.year, view.month]);

  function stepMonth(delta: number) {
    setView((v) => {
      const next = new Date(v.year, v.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  }

  function isDisabled(d: Date) {
    if (minDay && d < minDay) return true;
    if (maxDay && d > maxDay) return true;
    return false;
  }

  function handleDayClick(d: Date) {
    if (isDisabled(d)) return;
    if (mode === "single") {
      onSelect?.(d);
      setView({ year: d.getFullYear(), month: d.getMonth() });
      return;
    }
    const cur = range || { from: null, to: null };
    if (!cur.from || (cur.from && cur.to)) {
      onSelectRange?.({ from: d, to: null });
    } else if (d < cur.from) {
      onSelectRange?.({ from: d, to: cur.from });
    } else {
      onSelectRange?.({ from: cur.from, to: d });
    }
  }

  const fromDay = range?.from ? startOfDay(range.from) : null;
  const toDay = range?.to ? startOfDay(range.to) : null;

  return (
    <div className="u-cal">
      {mode === "single" && presets?.length ? (
        <div className="u-cal-presets" role="group" aria-label="Quick dates">
          {presets.map((p) => {
            const target = startOfDay(p.date());
            return (
              <button
                key={p.label}
                type="button"
                className="u-cal-preset"
                data-active={sameDay(value, target) || undefined}
                onClick={() => {
                  onSelect?.(target);
                  setView({ year: target.getFullYear(), month: target.getMonth() });
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {mode === "range" && rangePresets?.length ? (
        <div className="u-cal-presets" role="group" aria-label="Quick date ranges">
          {rangePresets.map((p) => {
            const r = p.range();
            const active = sameDay(fromDay, r.from) && sameDay(toDay, r.to);
            return (
              <button
                key={p.label}
                type="button"
                className="u-cal-preset"
                data-active={active || undefined}
                onClick={() => {
                  onSelectRange?.(r);
                  setView({ year: r.to.getFullYear(), month: r.to.getMonth() });
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="u-cal-head">
        <button
          type="button"
          className="u-cal-nav"
          aria-label="Previous month"
          onClick={() => stepMonth(-1)}
        >
          <IconChevronLeft size={18} />
        </button>
        <div className="flex items-center gap-2">
          <span className="u-cal-month">
            {MONTHS[view.month]} {view.year}
          </span>
          {view.year !== today.getFullYear() || view.month !== today.getMonth() ? (
            <button
              type="button"
              onClick={() => setView({ year: today.getFullYear(), month: today.getMonth() })}
              className="rounded-full bg-lime px-2 py-0.5 text-[11px] font-bold text-midnight"
            >
              Today
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className="u-cal-nav"
          aria-label="Next month"
          onClick={() => stepMonth(1)}
        >
          <IconChevronRight size={18} />
        </button>
      </div>

      <div className="u-cal-weekdays" aria-hidden="true">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="u-cal-grid" role="grid" aria-label={`${MONTHS[view.month]} ${view.year}`}>
        {cells.map(({ date, outside }) => {
          const disabled = isDisabled(date);
          const isToday = sameDay(date, today);
          const isStart = mode === "range" && sameDay(date, fromDay);
          const isEnd = mode === "range" && sameDay(date, toDay);
          const selected = mode === "single" ? sameDay(date, value) : isStart || isEnd;
          const inRange = mode === "range" && fromDay && toDay && date > fromDay && date < toDay;

          return (
            <button
              key={date.toISOString()}
              type="button"
              disabled={disabled}
              aria-label={formatShortDate(date)}
              aria-pressed={selected}
              data-outside={outside || undefined}
              data-today={isToday || undefined}
              data-selected={selected || undefined}
              data-in-range={inRange || undefined}
              data-range-start={isStart || undefined}
              data-range-end={isEnd || undefined}
              className="u-cal-day"
              onClick={() => handleDayClick(date)}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>

      {showTime && onTimeChange ? (
        <div className="flex items-center justify-between gap-3 border-t border-[rgba(11,31,51,0.08)] pt-3">
          <span className="text-[13px] font-semibold text-slate">Time</span>
          <TimePicker
            value={timeValue || "23:59"}
            onChange={onTimeChange}
            size="sm"
            className="w-[144px]"
            aria-label="Time"
          />
        </div>
      ) : null}

      {onDone ? (
        <div className="flex items-center justify-between gap-2 border-t border-[rgba(11,31,51,0.08)] pt-3">
          <span className="truncate font-mono text-[12px] text-slate">
            {mode === "range"
              ? formatCompactRange(fromDay, toDay)
              : value
                ? formatShortDate(value)
                : "No date selected"}
          </span>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={mode === "range" && (!fromDay || !toDay)}
            onClick={onDone}
          >
            Apply
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function DatePicker({
  value,
  onChange,
  placeholder = "Choose date",
  sheetTitle = "Choose date",
  minDate,
  maxDate,
  presets,
  showTime,
  timeValue,
  onTimeChange,
  clearable = true,
  id,
  size = "md",
  soft,
  disabled,
  className = "",
  "aria-label": ariaLabel,
}: {
  value: Date | null;
  onChange: (d: Date | null) => void;
  placeholder?: string;
  sheetTitle?: string;
  minDate?: Date;
  maxDate?: Date;
  presets?: DatePreset[];
  showTime?: boolean;
  timeValue?: string;
  onTimeChange?: (hhmm: string) => void;
  clearable?: boolean;
  id?: string;
  size?: "sm" | "md";
  soft?: boolean;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const f = useField(id);
  const phone = useMedia("(max-width: 639px)");
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  const label = value
    ? showTime && timeValue
      ? `${formatShortDate(value)} · ${timeValue}`
      : formatShortDate(value)
    : placeholder;

  const cal = (
    <Calendar
      mode="single"
      value={value}
      minDate={minDate}
      maxDate={maxDate}
      presets={presets}
      showTime={showTime}
      timeValue={timeValue}
      onTimeChange={onTimeChange}
      onSelect={(d) => {
        onChange(d);
        if (!showTime) close();
      }}
      onDone={showTime ? close : undefined}
    />
  );

  return (
    <>
      <div
        className={`u-control ${size === "sm" ? "u-control-sm" : ""} ${soft ? "u-control-soft" : ""} ${className}`}
        data-disabled={disabled || undefined}
      >
        <button
          ref={trigger}
          id={f.id}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={ariaLabel || sheetTitle}
          disabled={disabled}
          onClick={() => !disabled && setOpen((o) => !o)}
          className={`flex h-full w-full items-center gap-2.5 px-3.5 text-left text-[15px] outline-none ${
            value ? "font-medium text-midnight" : "text-slate/70"
          }`}
        >
          <IconCalendar size={17} className="shrink-0 text-scan" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </button>
        {clearable && value && !disabled ? (
          <button
            type="button"
            aria-label="Clear date"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
            }}
            className="mr-2 grid h-7 w-7 shrink-0 place-items-center rounded-full text-slate hover:bg-[rgba(11,31,51,0.06)] hover:text-midnight"
          >
            <IconX size={14} />
          </button>
        ) : null}
      </div>

      {phone ? (
        <Sheet open={open} onClose={close} title={sheetTitle} variant="sheet">
          {cal}
        </Sheet>
      ) : (
        <Popover open={open} anchor={trigger} onDismiss={close} minWidth={324} align="start">
          {cal}
        </Popover>
      )}
    </>
  );
}

export function DateRangePicker({
  value,
  onChange,
  presets = DEFAULT_RANGE_PRESETS,
  maxDate,
  sheetTitle = "Date range",
  align = "end",
  className = "",
}: {
  value: { from: Date; to: Date };
  onChange: (next: { from: Date; to: Date }) => void;
  presets?: RangePreset[];
  maxDate?: Date;
  sheetTitle?: string;
  align?: "start" | "end" | "stretch";
  className?: string;
}) {
  const phone = useMedia("(max-width: 639px)");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange>({ from: value.from, to: value.to });
  const trigger = useRef<HTMLButtonElement>(null);

  function openPicker() {
    setDraft({ from: value.from, to: value.to });
    setOpen(true);
  }

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function apply() {
    if (draft.from && draft.to) {
      onChange({ from: draft.from, to: draft.to });
      close();
    }
  }

  const cal = (
    <Calendar
      mode="range"
      range={draft}
      maxDate={maxDate}
      rangePresets={presets}
      onSelectRange={setDraft}
      onDone={apply}
    />
  );

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openPicker}
        className={`u-btn u-btn-white ${className}`}
      >
        <IconCalendar size={17} className="text-scan" />
        <span className="font-mono text-[13px] font-semibold">
          {formatCompactRange(value.from, value.to)}
        </span>
      </button>

      {phone ? (
        <Sheet open={open} onClose={close} title={sheetTitle} variant="sheet">
          {cal}
        </Sheet>
      ) : (
        <Popover open={open} anchor={trigger} onDismiss={close} minWidth={336} align={align}>
          {cal}
        </Popover>
      )}
    </>
  );
}
