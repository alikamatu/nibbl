"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IconX } from "./icons";

/** True when the media query matches. False on the server and on the first client render. */
export function useMedia(query: string) {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}

let locks = 0;
let saved = { overflow: "", paddingRight: "" };
/** Stops the page behind an overlay from scrolling. Nested overlays share one lock. */
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const body = document.body;
    if (locks === 0) {
      saved = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
      const gap = window.innerWidth - document.documentElement.clientWidth;
      body.style.overflow = "hidden";
      if (gap > 0) body.style.paddingRight = `${gap}px`;
    }
    locks++;
    return () => {
      locks--;
      if (locks === 0) {
        body.style.overflow = saved.overflow;
        body.style.paddingRight = saved.paddingRight;
      }
    };
  }, [active]);
}

/** Keeps an element mounted while its exit animation plays. */
export function usePresence(open: boolean, ms = 280) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setClosing(true);
    const t = setTimeout(
      () => {
        setMounted(false);
        setClosing(false);
      },
      reduce ? 0 : ms
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return { mounted, closing };
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Moves focus into the container, keeps Tab inside it, and gives focus back on close. */
export function useFocusTrap(
  ref: React.RefObject<HTMLElement>,
  active: boolean,
  onEscape?: () => void
) {
  const esc = useRef(onEscape);
  esc.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    const first =
      el.querySelector<HTMLElement>("[data-autofocus]") || el.querySelector<HTMLElement>(FOCUSABLE);
    (first || el).focus({ preventScroll: true });
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        esc.current?.();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (n) => n.offsetParent !== null || n === document.activeElement
      );
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const a = items[0];
      const z = items[items.length - 1];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    }
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("keydown", onKey);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [active, ref]);
}

const noopSub = () => () => {};

export function Portal({ children }: { children: ReactNode }) {
  const isClient = useSyncExternalStore(
    noopSub,
    () => true,
    () => false
  );
  return isClient ? createPortal(children, document.body) : null;
}

/** Drag the grip down to dismiss, like a native sheet. */
function useDragToClose(ref: React.RefObject<HTMLElement>, onClose: () => void) {
  const start = useRef<{ y: number; t: number } | null>(null);
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      start.current = { y: e.clientY, t: performance.now() };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      if (ref.current) ref.current.style.transition = "none";
    },
    [ref]
  );
  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!start.current || !ref.current) return;
      const dy = Math.max(0, e.clientY - start.current.y);
      ref.current.style.transform = `translateY(${dy}px)`;
    },
    [ref]
  );
  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const s = start.current;
      start.current = null;
      const el = ref.current;
      if (!s || !el) return;
      const dy = e.clientY - s.y;
      const v = dy / Math.max(1, performance.now() - s.t);
      el.style.transition = "transform 0.4s cubic-bezier(0.16, 1, 0.3, 1)";
      if (dy > 120 || v > 0.6) {
        el.style.transform = "translateY(100%)";
        setTimeout(onClose, 180);
      } else {
        el.style.transform = "";
      }
    },
    [ref, onClose]
  );
  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  /** Visually hidden title, for sheets whose content already says what they are. */
  srTitle?: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** "dialog" is a sheet on phones and a centred dialog from 640px up. */
  variant?: "sheet" | "dialog";
  role?: "dialog" | "alertdialog";
  className?: string;
  hideClose?: boolean;
};

/** A bottom sheet on phones, optionally a centred dialog on wider screens. */
export function Sheet({
  open,
  onClose,
  title,
  srTitle,
  description,
  children,
  footer,
  variant = "dialog",
  role = "dialog",
  className = "",
  hideClose,
}: SheetProps) {
  const { mounted, closing } = usePresence(open);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useScrollLock(mounted);
  useFocusTrap(ref, open && mounted, onClose);
  const drag = useDragToClose(ref, onClose);
  if (!mounted) return null;
  return (
    <Portal>
      <div className="u-scrim" data-closing={closing || undefined} onClick={onClose} />
      <div
        ref={ref}
        role={role}
        aria-modal="true"
        aria-labelledby={title || srTitle ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={`u-sheet ${className}`}
        data-variant={variant}
        data-closing={closing || undefined}
      >
        <div className="u-sheet-grip" aria-hidden="true" {...drag} />
        {title || srTitle ? (
          <div className={title ? "u-sheet-head" : "u-sr"}>
            <div className="min-w-0">
              <h2 id={titleId} className="u-sheet-title">
                {title || srTitle}
              </h2>
              {description ? (
                <p id={descId} className="mt-1.5 text-[15px] leading-[22px] text-slate">
                  {description}
                </p>
              ) : null}
            </div>
            {!hideClose && title ? (
              <button
                type="button"
                className="u-btn u-btn-soft u-btn-sm u-btn-icon"
                onClick={onClose}
                aria-label="Close"
              >
                <IconX size={18} />
              </button>
            ) : null}
          </div>
        ) : null}
        {children ? <div className="u-sheet-body">{children}</div> : null}
        {footer ? <div className="u-sheet-foot">{footer}</div> : null}
      </div>
    </Portal>
  );
}
