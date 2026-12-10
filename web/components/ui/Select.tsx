"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useField } from "./Field";
import { IconCheck, IconChevron } from "./icons";
import { Portal, Sheet, useMedia, usePresence } from "./Overlay";

export type SelectOption<V extends string = string> = {
  value: V;
  label: string;
  description?: string;
  disabled?: boolean;
};

type SelectProps<V extends string> = {
  value: V | "";
  onChange: (value: V) => void;
  options: SelectOption<V>[];
  placeholder?: string;
  /** Title of the sheet on phones. Defaults to the field label's text. */
  sheetTitle?: string;
  name?: string;
  id?: string;
  size?: "sm" | "md";
  soft?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  "aria-label"?: string;
};

/**
 * A select-only combobox (WAI-ARIA APG pattern). Focus stays on the trigger;
 * arrows, Home/End, Enter, Escape and type-ahead work. On phones the list
 * opens as a bottom sheet with big touch targets.
 */
export function Select<V extends string>({
  value,
  onChange,
  options,
  placeholder = "Choose…",
  sheetTitle,
  name,
  id,
  size = "md",
  soft,
  disabled,
  invalid,
  className = "",
  "aria-label": ariaLabel,
}: SelectProps<V>) {
  const f = useField(id);
  const listId = useId();
  const phone = useMedia("(max-width: 639px)");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const trigger = useRef<HTMLButtonElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;
  const bad = invalid ?? f.invalid;

  const enabled = useCallback((i: number) => i >= 0 && !options[i]?.disabled, [options]);
  const step = useCallback(
    (from: number, dir: 1 | -1) => {
      for (let i = 1; i <= options.length; i++) {
        const n = (from + dir * i + options.length) % options.length;
        if (enabled(n)) return n;
      }
      return from;
    },
    [options.length, enabled]
  );

  function openList() {
    if (disabled) return;
    setActive(selectedIndex >= 0 ? selectedIndex : step(-1, 1));
    setOpen(true);
  }
  function close(refocus = true) {
    setOpen(false);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  }
  function pick(i: number) {
    if (!enabled(i)) return;
    onChange(options[i].value);
    close();
  }
  function typeahead(ch: string) {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > 600 ? ch : t.text + ch;
    t.at = now;
    const q = t.text.toLowerCase();
    const start = open ? active : selectedIndex;
    for (let i = 1; i <= options.length; i++) {
      const n = (start + i + options.length) % options.length;
      if (enabled(n) && options[n].label.toLowerCase().startsWith(q)) return n;
    }
    return -1;
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    const k = e.key;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(k)) {
        e.preventDefault();
        openList();
      } else if (k.length === 1 && /\S/.test(k)) {
        const n = typeahead(k);
        if (n >= 0) onChange(options[n].value);
      }
      return;
    }
    if (k === "ArrowDown") {
      e.preventDefault();
      setActive((a) => step(a, 1));
    } else if (k === "ArrowUp") {
      e.preventDefault();
      setActive((a) => step(a, -1));
    } else if (k === "Home" || k === "PageUp") {
      e.preventDefault();
      setActive(step(-1, 1));
    } else if (k === "End" || k === "PageDown") {
      e.preventDefault();
      setActive(step(options.length, -1));
    } else if (k === "Enter" || k === " ") {
      e.preventDefault();
      pick(active);
    } else if (k === "Escape") {
      e.preventDefault();
      close();
    } else if (k === "Tab") {
      if (enabled(active)) onChange(options[active].value);
      setOpen(false);
    } else if (k.length === 1 && /\S/.test(k)) {
      const n = typeahead(k);
      if (n >= 0) setActive(n);
    }
  }

  const optionId = (i: number) => `${listId}-o${i}`;
  const label = sheetTitle || ariaLabel || "Choose an option";

  return (
    <>
      <div
        className={`u-control ${size === "sm" ? "u-control-sm" : ""} ${soft ? "u-control-soft" : ""} ${className}`}
        data-invalid={bad || undefined}
        data-disabled={disabled || undefined}
      >
        <button
          ref={trigger}
          id={f.id}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && !phone && active >= 0 ? optionId(active) : undefined}
          aria-invalid={bad || undefined}
          aria-describedby={f.describedBy}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabel ? undefined : `${f.id}-label ${f.id}`}
          disabled={disabled}
          className="u-select-trigger"
          onClick={() => (open ? close() : openList())}
          onKeyDown={onKeyDown}
        >
          <span className="u-select-value" data-placeholder={!selected || undefined}>
            {selected ? selected.label : placeholder}
          </span>
          <IconChevron size={18} className="u-chevron" />
        </button>
        {name ? <input type="hidden" name={name} value={value} /> : null}
      </div>

      {phone ? (
        <Sheet open={open} onClose={() => close()} title={label} variant="sheet">
          <ListBox
            id={listId}
            options={options}
            value={value}
            active={active}
            setActive={setActive}
            pick={pick}
            optionId={optionId}
            label={label}
            focusable
            onKeyDown={onKeyDown}
          />
        </Sheet>
      ) : (
        <Popover open={open} anchor={trigger} onDismiss={() => close(false)}>
          <ListBox
            id={listId}
            options={options}
            value={value}
            active={active}
            setActive={setActive}
            pick={pick}
            optionId={optionId}
            label={label}
          />
        </Popover>
      )}
    </>
  );
}

function ListBox<V extends string>({
  id,
  options,
  value,
  active,
  setActive,
  pick,
  optionId,
  label,
  focusable,
  onKeyDown,
}: {
  id: string;
  options: SelectOption<V>[];
  value: string;
  active: number;
  setActive: (i: number) => void;
  pick: (i: number) => void;
  optionId: (i: number) => string;
  label: string;
  focusable?: boolean;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(`#${CSS.escape(optionId(active))}`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active, optionId]);
  return (
    <ul
      ref={ref}
      id={id}
      role="listbox"
      aria-label={label}
      aria-activedescendant={focusable && active >= 0 ? optionId(active) : undefined}
      tabIndex={focusable ? 0 : -1}
      data-autofocus={focusable || undefined}
      className="u-listbox"
      onKeyDown={onKeyDown}
    >
      {options.map((o, i) => (
        <li
          key={o.value}
          id={optionId(i)}
          role="option"
          aria-selected={o.value === value}
          aria-disabled={o.disabled || undefined}
          data-active={i === active || undefined}
          className="u-option"
          onPointerMove={() => !o.disabled && i !== active && setActive(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pick(i)}
        >
          <span className="u-option-text">
            {o.label}
            {o.description ? <span className="u-option-desc">{o.description}</span> : null}
          </span>
          <IconCheck size={18} className="u-option-check" />
        </li>
      ))}
    </ul>
  );
}

/** A floating panel pinned under (or above) its anchor, kept in place while the page scrolls. */
export function Popover({
  open,
  anchor,
  onDismiss,
  children,
  minWidth = 220,
  align = "stretch",
}: {
  open: boolean;
  anchor: React.RefObject<HTMLElement>;
  onDismiss: () => void;
  children: React.ReactNode;
  minWidth?: number;
  align?: "stretch" | "start" | "end";
}) {
  const { mounted, closing } = usePresence(open, 180);
  const [popEl, setPopEl] = useState<HTMLDivElement | null>(null);
  const pop = useRef<HTMLDivElement | null>(null);
  const setPopRef = useCallback((node: HTMLDivElement | null) => {
    pop.current = node;
    setPopEl(node);
  }, []);
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    if (!mounted || !popEl) {
      if (!mounted) setPos({ visibility: "hidden" });
      return;
    }
    function place() {
      const a = anchor.current?.closest(".u-control, [data-anchor]") || anchor.current;
      const p = pop.current;
      if (!a || !p) return;
      const r = a.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const maxW = Math.max(0, vw - 24);
      const rawWidth =
        align === "stretch" ? Math.max(r.width, minWidth) : Math.max(minWidth, p.offsetWidth);
      const width = Math.min(rawWidth, maxW);
      const h = p.offsetHeight;
      const below = vh - r.bottom - 12;
      const up = below < Math.min(h, 240) && r.top > below;
      let left = align === "end" ? r.right - width : r.left;
      left = Math.min(Math.max(12, left), vw - width - 12);
      setPos({
        left,
        width: align === "stretch" ? width : undefined,
        maxWidth: maxW,
        top: up ? undefined : r.bottom + 8,
        bottom: up ? vh - r.top + 8 : undefined,
        ["--origin" as string]: up ? "bottom center" : "top center",
        ["--dy" as string]: up ? "6px" : "-6px",
      });
    }
    place();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    ro?.observe(popEl);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [mounted, popEl, anchor, minWidth, align]);

  useEffect(() => {
    if (!open) return;
    function down(e: PointerEvent) {
      const t = e.target as Node;
      if (pop.current?.contains(t) || anchor.current?.contains(t)) return;
      onDismiss();
    }
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open, anchor, onDismiss]);

  if (!mounted) return null;
  return (
    <Portal>
      <div ref={setPopRef} className="u-pop" style={pos} data-closing={closing || undefined}>
        {children}
      </div>
    </Portal>
  );
}
