"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui";
import { IconPin, IconSearch } from "@/components/ui/icons";
import "./geo.css";

export type Place = { label: string; name: string; detail?: string; lat: number; lng: number };

/**
 * Address search with suggestions as you type. Searches go through our API
 * (cached and rate-limited there), never straight to the map provider.
 * Debounced, cancels stale requests, and works with the keyboard and
 * screen readers (ARIA combobox).
 */
export function PlaceSearch({
  search,
  onPick,
  placeholder = "Search for your street, area or a place nearby",
  initial = "",
  invalid,
  id,
}: {
  search: (q: string, signal: AbortSignal) => Promise<Place[]>;
  onPick: (p: Place) => void;
  placeholder?: string;
  initial?: string;
  invalid?: boolean;
  id?: string;
}) {
  const [q, setQ] = useState(initial);
  const [results, setResults] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [state, setState] = useState<"idle" | "loading" | "empty" | "error">("idle");
  const [error, setError] = useState("");
  const listId = useId();
  const picked = useRef(initial);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => setQ(initial), [initial]);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 3 || text === picked.current) {
      setResults([]);
      setState("idle");
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setState("loading");
      try {
        const found = await search(text, ctrl.signal);
        setResults(found);
        setActive(found.length ? 0 : -1);
        setState(found.length ? "idle" : "empty");
        setOpen(true);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setResults([]);
        setError(e instanceof Error ? e.message : "Address search isn't available right now.");
        setState("error");
        setOpen(true);
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, search]);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  function choose(p: Place) {
    picked.current = p.label;
    setQ(p.label);
    setOpen(false);
    setResults([]);
    onPick(p);
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || !results.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      choose(results[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const showList = open && (results.length > 0 || state === "empty" || state === "error");
  return (
    <div ref={wrap} className="geo-search">
      <Input
        id={id}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 && showList ? `${listId}-${active}` : undefined}
        autoComplete="off"
        inputMode="search"
        enterKeyHint="search"
        value={q}
        invalid={invalid}
        onChange={(e) => {
          setQ(e.target.value);
          picked.current = "";
        }}
        onFocus={() => results.length && setOpen(true)}
        onKeyDown={onKey}
        placeholder={placeholder}
        maxLength={120}
        start={<IconSearch size={18} />}
        end={state === "loading" ? <span className="u-spinner" aria-hidden="true" /> : undefined}
      />
      {showList ? (
        <div className="geo-pop u-surface" role="presentation">
          {results.length ? (
            <ul id={listId} role="listbox" className="u-listbox" aria-label="Suggested addresses">
              {results.map((p, i) => (
                <li
                  key={`${p.lat},${p.lng},${p.label}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active}
                  className="u-option"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => choose(p)}
                  onMouseEnter={() => setActive(i)}
                >
                  <IconPin size={18} className="shrink-0 text-slate" />
                  <span className="u-option-text">
                    {p.name}
                    {p.detail ? <span className="u-option-desc">{p.detail}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-3 text-[14px] text-slate" role="status">
              {state === "error"
                ? error
                : "No matches. Try a nearby place or area, or use your current location."}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
