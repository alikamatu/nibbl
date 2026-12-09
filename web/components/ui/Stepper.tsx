"use client";

import { useRef } from "react";
import { IconMinus, IconPlus } from "./icons";

/** A − value + control with fixed width, so the row never shifts as the number changes. */
export function Stepper({
  value,
  onChange,
  min = 0,
  max = 99,
  step = 1,
  label,
  size = "md",
  busy,
  format = (n: number) => String(n),
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** What is being counted, for screen readers: "Quantity of Jollof rice". */
  label: string;
  size?: "sm" | "md";
  busy?: boolean;
  format?: (n: number) => string;
}) {
  const last = useRef(value);
  const dir = value >= last.current ? -1 : 1;
  last.current = value;
  const icon = size === "sm" ? 16 : 18;
  return (
    <div
      className={`u-stepper ${size === "sm" ? "u-stepper-sm" : ""}`}
      role="group"
      aria-label={label}
      aria-busy={busy || undefined}
    >
      <button
        type="button"
        aria-label={`Fewer, ${label}`}
        disabled={busy || value - step < min}
        onClick={() => onChange(Math.max(min, value - step))}
      >
        <IconMinus size={icon} />
      </button>
      <output aria-live="polite" aria-atomic="true">
        <span key={value} className="u-bump" style={{ ["--bump" as string]: `${dir * 40}%` }}>
          {format(value)}
        </span>
      </output>
      <button
        type="button"
        aria-label={`More, ${label}`}
        disabled={busy || value + step > max}
        onClick={() => onChange(Math.min(max, value + step))}
      >
        <IconPlus size={icon} />
      </button>
    </div>
  );
}
