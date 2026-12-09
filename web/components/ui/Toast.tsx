"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, type ButtonVariant } from "./Button";
import { IconAlert, IconCheck, IconInfo, IconX } from "./icons";
import { Sheet } from "./Overlay";

/* ---------- Toasts ---------- */

type ToastTone = "success" | "error" | "info";
type Toast = { id: number; tone: ToastTone; message: ReactNode; closing?: boolean };
type ToastApi = {
  show: (message: ReactNode, tone?: ToastTone) => void;
  success: (message: ReactNode) => void;
  error: (message: ReactNode) => void;
  info: (message: ReactNode) => void;
};

const ToastCtx = createContext<ToastApi | null>(null);

export function useToast() {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error("useToast needs <UIProvider>");
  return ctx;
}

const toastIcon: Record<ToastTone, ReactNode> = {
  success: <IconCheck size={16} strokeWidth={2.6} />,
  error: <IconAlert size={16} />,
  info: <IconInfo size={16} />,
};

function ToastItem({ t, dismiss }: { t: Toast; dismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const start = useRef<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paused || t.closing) return;
    const ms = t.tone === "error" ? 6500 : 4000;
    const timer = setTimeout(() => dismiss(t.id), ms);
    return () => clearTimeout(timer);
  }, [paused, t.closing, t.id, t.tone, dismiss]);
  return (
    <div
      ref={ref}
      className="u-toast"
      data-tone={t.tone}
      data-closing={t.closing || undefined}
      role={t.tone === "error" ? "alert" : "status"}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onPointerDown={(e) => {
        start.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (start.current === null || !ref.current) return;
        const dx = e.clientX - start.current;
        ref.current.style.transform = `translateX(${dx}px)`;
        ref.current.style.opacity = String(1 - Math.min(1, Math.abs(dx) / 220));
      }}
      onPointerUp={(e) => {
        if (start.current === null || !ref.current) return;
        const dx = e.clientX - start.current;
        start.current = null;
        if (Math.abs(dx) > 90) dismiss(t.id);
        else {
          ref.current.style.transform = "";
          ref.current.style.opacity = "";
        }
      }}
    >
      <span className="u-toast-icon">{toastIcon[t.tone]}</span>
      <span className="u-toast-msg">{t.message}</span>
      <button className="u-toast-x" onClick={() => dismiss(t.id)} aria-label="Dismiss">
        <IconX size={16} />
      </button>
    </div>
  );
}

/* ---------- Confirm ---------- */

type ConfirmOptions = {
  title: ReactNode;
  body?: ReactNode;
  confirm?: string;
  cancel?: string;
  tone?: "default" | "danger";
};
type ConfirmState = ConfirmOptions & { resolve: (ok: boolean) => void };
const ConfirmCtx = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null);

/** An in-page replacement for window.confirm. Resolves true when confirmed. */
export function useConfirm() {
  const ctx = useContext(ConfirmCtx);
  if (!ctx) throw new Error("useConfirm needs <UIProvider>");
  return ctx;
}

/* ---------- Provider ---------- */

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.map((t) => (t.id === id ? { ...t, closing: true } : t)));
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), 300);
  }, []);
  const toast = useMemo<ToastApi>(() => {
    const show = (message: ReactNode, tone: ToastTone = "info") => {
      const id = ++seq.current;
      setToasts((all) => [...all.slice(-2), { id, tone, message }]);
    };
    return {
      show,
      success: (m) => show(m, "success"),
      error: (m) => show(m, "error"),
      info: (m) => show(m, "info"),
    };
  }, []);

  const [ask, setAsk] = useState<ConfirmState | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const confirm = useCallback(
    (o: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setAsk({ ...o, resolve });
        setAskOpen(true);
      }),
    []
  );
  function settle(ok: boolean) {
    ask?.resolve(ok);
    setAskOpen(false);
  }
  const confirmVariant: ButtonVariant = ask?.tone === "danger" ? "danger" : "primary";

  return (
    <ToastCtx.Provider value={toast}>
      <ConfirmCtx.Provider value={confirm}>
        {children}
        <div className="u-toasts" aria-live="polite">
          {toasts.map((t) => (
            <ToastItem key={t.id} t={t} dismiss={dismiss} />
          ))}
        </div>
        <Sheet
          open={askOpen}
          onClose={() => settle(false)}
          title={ask?.title}
          description={ask?.body}
          role="alertdialog"
          hideClose
          footer={
            <>
              <Button
                variant="soft"
                onClick={() => settle(false)}
                className="sm:min-w-[120px]"
                data-autofocus={ask?.tone === "danger" || undefined}
              >
                {ask?.cancel || "Cancel"}
              </Button>
              <Button
                variant={confirmVariant}
                onClick={() => settle(true)}
                className="sm:min-w-[120px]"
                data-autofocus={ask?.tone !== "danger" || undefined}
              >
                {ask?.confirm || "Continue"}
              </Button>
            </>
          }
        />
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}
