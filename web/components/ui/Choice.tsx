"use client";

import {
  forwardRef,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";

/*
 * Every control here is a real <input> (visually hidden) under a custom face,
 * so keyboard, forms, autofill and screen readers behave exactly like native.
 */

type BaseProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange" | "size"> & {
  label: ReactNode;
  description?: ReactNode;
  onChange?: (checked: boolean) => void;
  /** Draw the whole row as a tappable card. */
  card?: boolean;
  aside?: ReactNode;
};

function Row({
  card,
  disabled,
  className = "",
  children,
}: {
  card?: boolean;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label
      className={`u-choice ${card ? "u-card-choice" : ""} ${className}`}
      data-disabled={disabled || undefined}
    >
      {children}
    </label>
  );
}

function Text({ label, description }: { label: ReactNode; description?: ReactNode }) {
  return (
    <span className="u-choice-text">
      {label}
      {description ? <span className="u-choice-desc">{description}</span> : null}
    </span>
  );
}

export const Checkbox = forwardRef<HTMLInputElement, BaseProps & { indeterminate?: boolean }>(
  function Checkbox(
    { label, description, onChange, card, aside, className, disabled, indeterminate, ...rest },
    ref
  ) {
    const inner = useRef<HTMLInputElement | null>(null);
    useEffect(() => {
      if (inner.current) inner.current.indeterminate = !!indeterminate;
    }, [indeterminate]);
    return (
      <Row card={card} disabled={disabled} className={className}>
        <input
          ref={(n) => {
            inner.current = n;
            if (typeof ref === "function") ref(n);
            else if (ref) ref.current = n;
          }}
          type="checkbox"
          className="u-sr"
          disabled={disabled}
          onChange={(e) => onChange?.(e.target.checked)}
          {...rest}
        />
        <span className="u-box" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <path
              d={indeterminate ? "M4 8h8" : "M3.5 8.5 6.5 11.5 12.5 5"}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={indeterminate ? { strokeDashoffset: 0 } : undefined}
            />
          </svg>
        </span>
        <Text label={label} description={description} />
        {aside ? <span className="u-aside">{aside}</span> : null}
      </Row>
    );
  }
);

export const Switch = forwardRef<HTMLInputElement, BaseProps>(function Switch(
  { label, description, onChange, card, aside, className, disabled, ...rest },
  ref
) {
  return (
    <Row card={card} disabled={disabled} className={`u-choice-center ${className || ""}`}>
      <Text label={label} description={description} />
      {aside ? <span className="u-aside">{aside}</span> : null}
      <input
        ref={ref}
        type="checkbox"
        role="switch"
        className="u-sr"
        disabled={disabled}
        onChange={(e) => onChange?.(e.target.checked)}
        {...rest}
      />
      <span className="u-switch" aria-hidden="true" />
    </Row>
  );
});

export type ChoiceOption<V extends string> = {
  value: V;
  label: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  disabled?: boolean;
};

type GroupProps<V extends string> = {
  legend: ReactNode;
  value: V | "";
  onChange: (value: V) => void;
  options: ChoiceOption<V>[];
  name?: string;
  hint?: ReactNode;
  card?: boolean;
  /** Columns from 640px up. Phones always get one column. */
  columns?: 1 | 2 | 3;
  srLegend?: boolean;
  className?: string;
};

export function RadioGroup<V extends string>({
  legend,
  value,
  onChange,
  options,
  name,
  hint,
  card = true,
  columns = 1,
  srLegend,
  className = "",
}: GroupProps<V>) {
  const auto = useId();
  const group = name || auto;
  const cols = columns === 3 ? "sm:grid-cols-3" : columns === 2 ? "sm:grid-cols-2" : "";
  return (
    <fieldset className={`u-field min-w-0 ${className}`}>
      <legend className={srLegend ? "u-sr" : "u-label mb-2"}>{legend}</legend>
      <div className={`grid gap-2.5 ${cols}`}>
        {options.map((o) => (
          <Row key={o.value} card={card} disabled={o.disabled}>
            <input
              type="radio"
              className="u-sr"
              name={group}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
            />
            <span className="u-dot" aria-hidden="true" />
            <Text label={o.label} description={o.description} />
            {o.aside ? <span className="u-aside">{o.aside}</span> : null}
          </Row>
        ))}
      </div>
      {hint ? <p className="u-hint mt-1">{hint}</p> : null}
    </fieldset>
  );
}

/** Pick several from a list, drawn as option cards. */
export function CheckboxGroup<V extends string>({
  legend,
  value,
  onChange,
  options,
  max,
  hint,
  columns = 1,
  srLegend,
  className = "",
}: Omit<GroupProps<V>, "value" | "onChange" | "card" | "name"> & {
  value: V[];
  onChange: (value: V[]) => void;
  max?: number;
}) {
  const cols = columns === 3 ? "sm:grid-cols-3" : columns === 2 ? "sm:grid-cols-2" : "";
  const full = max !== undefined && value.length >= max;
  return (
    <fieldset className={`u-field min-w-0 ${className}`}>
      <legend className={srLegend ? "u-sr" : "u-label mb-2"}>{legend}</legend>
      <div className={`grid gap-2.5 ${cols}`}>
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <Checkbox
              key={o.value}
              card
              label={o.label}
              description={o.description}
              aside={o.aside}
              checked={on}
              disabled={o.disabled || (!on && full)}
              onChange={(c) =>
                onChange(c ? [...value, o.value] : value.filter((v) => v !== o.value))
              }
            />
          );
        })}
      </div>
      {hint ? <p className="u-hint mt-1">{hint}</p> : null}
    </fieldset>
  );
}

/** iOS-style segmented control. A radio group under the hood, with a sliding thumb. */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  label,
  size = "md",
  className = "",
}: {
  value: V;
  onChange: (value: V) => void;
  options: { value: V; label: ReactNode }[];
  label: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const name = useId();
  const box = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    function measure() {
      const item = el!.querySelectorAll<HTMLElement>("label")[index];
      if (item) setThumb({ x: item.offsetLeft, w: item.offsetWidth });
    }
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [index, options.length]);
  const inset = size === "sm" ? 3 : 4;
  return (
    <div
      ref={box}
      role="radiogroup"
      aria-label={label}
      className={`u-seg ${size === "sm" ? "u-seg-sm" : ""} ${className}`}
    >
      {thumb ? (
        <span
          className="u-seg-thumb"
          aria-hidden="true"
          style={{ width: thumb.w, transform: `translateX(${thumb.x - inset}px)` }}
        />
      ) : null}
      {options.map((o) => (
        <label key={o.value}>
          <input
            type="radio"
            className="u-sr"
            name={name}
            value={o.value}
            checked={o.value === value}
            onChange={() => onChange(o.value)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

/** Single-select chips that scroll sideways on phones. */
export function ChipGroup<V extends string>({
  value,
  onChange,
  options,
  label,
  className = "",
}: {
  value: V;
  onChange: (value: V) => void;
  options: { value: V; label: ReactNode }[];
  label: string;
  className?: string;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={`u-chips ${className}`}>
      {options.map((o) => (
        <label key={o.value} className="u-chip cursor-pointer">
          <input
            type="radio"
            className="u-sr"
            name={name}
            value={o.value}
            checked={o.value === value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}
