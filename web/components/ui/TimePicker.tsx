"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./Button";
import { useField } from "./Field";
import { IconClock } from "./icons";
import { Sheet, useMedia } from "./Overlay";
import { Popover } from "./Select";

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = ["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"];

const SERVICE_PRESETS = ["07:00", "09:00", "11:00", "12:00", "17:00", "22:00", "23:00", "00:00"];

export function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = (hhmm || "09:00").split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

function splitTime(v?: string): [string, string] {
  if (!v || !/^\d{2}:\d{2}$/.test(v)) return ["09", "00"];
  const [h, m] = v.split(":");
  return [h, m];
}

export function TimePanel({
  value,
  onChange,
  onDone,
  presets = SERVICE_PRESETS,
}: {
  value: string;
  onChange: (next: string) => void;
  onDone?: () => void;
  presets?: string[];
}) {
  const [hour, minute] = splitTime(value);
  const hourListRef = useRef<HTMLDivElement>(null);
  const minListRef = useRef<HTMLDivElement>(null);

  const minuteOptions = useMemo(() => {
    if (MINUTES.includes(minute)) return MINUTES;
    return [...MINUTES, minute].sort();
  }, [minute]);

  useEffect(() => {
    hourListRef.current
      ?.querySelector<HTMLElement>('[data-selected="true"]')
      ?.scrollIntoView({ block: "center" });
    minListRef.current
      ?.querySelector<HTMLElement>('[data-selected="true"]')
      ?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <div className="u-time-panel">
      <div className="u-time-readout">
        <div>
          <p className="label text-lime">Selected time</p>
          <p className="mt-0.5 font-mono text-[22px] font-bold leading-none tracking-tight">
            {hour}:{minute}
          </p>
        </div>
        <span className="rounded-full bg-white/10 px-2.5 py-1 font-mono text-[12px] font-semibold text-white/90">
          {formatTime12h(`${hour}:${minute}`)}
        </span>
      </div>

      {presets.length > 0 ? (
        <div className="u-cal-presets" role="group" aria-label="Common times">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              className="u-cal-preset font-mono"
              data-active={value === p || undefined}
              onClick={() => onChange(p)}
            >
              {p}
            </button>
          ))}
        </div>
      ) : null}

      <div className="u-time-cols">
        <div>
          <p className="mb-1.5 text-center font-mono text-[11px] font-bold uppercase tracking-wider text-slate">
            Hour
          </p>
          <div ref={hourListRef} className="u-time-col" role="listbox" aria-label="Hour">
            {HOURS.map((h) => (
              <button
                key={h}
                type="button"
                role="option"
                aria-selected={h === hour}
                data-selected={h === hour || undefined}
                className="u-time-opt"
                onClick={() => onChange(`${h}:${minute}`)}
              >
                {h}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-center font-mono text-[11px] font-bold uppercase tracking-wider text-slate">
            Min
          </p>
          <div ref={minListRef} className="u-time-col" role="listbox" aria-label="Minute">
            {minuteOptions.map((m) => (
              <button
                key={m}
                type="button"
                role="option"
                aria-selected={m === minute}
                data-selected={m === minute || undefined}
                className="u-time-opt"
                onClick={() => onChange(`${hour}:${m}`)}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {onDone ? (
        <Button type="button" variant="primary" size="sm" block onClick={onDone}>
          Done
        </Button>
      ) : null}
    </div>
  );
}

export function TimePicker({
  value,
  onChange,
  sheetTitle = "Choose time",
  id,
  size = "md",
  soft,
  disabled,
  className = "",
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  sheetTitle?: string;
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
          className="flex h-full w-full items-center justify-between gap-2 px-3 text-left font-mono text-[14px] font-semibold text-midnight outline-none"
        >
          <span className="flex min-w-0 items-center gap-2">
            <IconClock size={16} className="shrink-0 text-slate" />
            <span className="truncate">{value || "09:00"}</span>
          </span>
          <span className="hidden text-[11px] font-medium text-slate xs:inline">
            {formatTime12h(value || "09:00").split(" ")[1]}
          </span>
        </button>
      </div>

      {phone ? (
        <Sheet open={open} onClose={close} title={sheetTitle} variant="sheet">
          <TimePanel value={value || "09:00"} onChange={onChange} onDone={close} />
        </Sheet>
      ) : (
        <Popover open={open} anchor={trigger} onDismiss={close} minWidth={276} align="start">
          <TimePanel value={value || "09:00"} onChange={onChange} onDone={close} />
        </Popover>
      )}
    </>
  );
}
