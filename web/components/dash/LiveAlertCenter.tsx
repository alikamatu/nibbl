"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  IconArrowRight,
  IconBell,
  IconChat,
  IconCheck,
  IconImage,
  IconOrders,
} from "@/components/ui/icons";
import { staffToken } from "@/lib/api";
import { API, money } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type OrderLineLite = { name: string; qty: number; photoUrl?: string };
type OrderLite = {
  id: string;
  tableLabel?: string;
  number?: string;
  guestName?: string;
  lines?: OrderLineLite[];
  status?: string;
  total?: number;
  createdAt?: string;
};
type CallLite = {
  id: string;
  tableLabel?: string;
  reason?: string;
  status?: string;
  createdAt?: string;
};
type FeedbackLite = {
  id: string;
  tableLabel?: string;
  guestName?: string;
  rating?: number;
  comment?: string;
  private?: boolean;
  status?: string;
  createdAt?: string;
};

export type LiveAlert = {
  key: string; // "order:<id>" | "call:<id>" | "feedback:<id>"
  kind: "order" | "call" | "feedback";
  title: string;
  summary: string;
  detail: string;
  meta: string;
  href: string;
  createdAt: string;
  items?: OrderLineLite[];
};

const ALERTS_KEY = "nibbl.dash.alerts.v1";
const SEEN_KEY = "nibbl.dash.seen.v1";
const MAX_SEEN = 400;

const CALL_REASONS: Record<string, string> = {
  water: "Asked for water",
  bill: "Asked for the bill",
  help: "Needs assistance",
};

function readAlerts(): LiveAlert[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(ALERTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAlerts(alerts: LiveAlert[]) {
  if (typeof window === "undefined") return;
  try {
    if (alerts.length === 0) sessionStorage.removeItem(ALERTS_KEY);
    else sessionStorage.setItem(ALERTS_KEY, JSON.stringify(alerts));
  } catch {
    /* ignore quota errors */
  }
}

function readSeen(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function writeSeen(seen: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    const arr = Array.from(seen);
    const trimmed = arr.length > MAX_SEEN ? arr.slice(arr.length - MAX_SEEN) : arr;
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(trimmed));
  } catch {
    /* ignore */
  }
}

export function clearLiveAlertsStorage() {
  buzzer.stop();
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(ALERTS_KEY);
    sessionStorage.removeItem(SEEN_KEY);
  } catch {
    /* ignore */
  }
}

function formatOrderAlert(o: OrderLite, currency: string): LiveAlert {
  const table = o.tableLabel?.trim() || "Table";
  const lines = Array.isArray(o.lines) ? o.lines : [];
  const totalQty = lines.reduce((sum, l) => sum + (l.qty || 1), 0);
  const itemPreview = lines
    .slice(0, 3)
    .map((l) => `${l.qty || 1}× ${l.name}`)
    .join(", ");
  const extra = lines.length > 3 ? ` +${lines.length - 3} more` : "";
  const amount = typeof o.total === "number" ? money(o.total, currency) : "";
  const countLabel =
    totalQty > 0 ? `${totalQty} item${totalQty === 1 ? "" : "s"}` : "Incoming order";

  return {
    key: `order:${o.id}`,
    kind: "order",
    title: `New order · ${table}`,
    summary: [countLabel, amount].filter(Boolean).join(" · "),
    detail: itemPreview ? `${itemPreview}${extra}` : o.guestName || "New guest order placed",
    meta: o.number ? `#${o.number}` : "Order",
    href: "/dashboard",
    createdAt: o.createdAt || new Date().toISOString(),
    items: lines.slice(0, 6).map((l) => ({
      name: l.name,
      qty: l.qty || 1,
      photoUrl: l.photoUrl,
    })),
  };
}

function formatCallAlert(c: CallLite): LiveAlert {
  const table = c.tableLabel?.trim() || "Table";
  const reasonKey = (c.reason || "").toLowerCase();
  const reason = CALL_REASONS[reasonKey] || c.reason || "Needs a waiter";

  return {
    key: `call:${c.id}`,
    kind: "call",
    title: `Table call · ${table}`,
    summary: reason,
    detail: `${table} tapped Call waiter and is waiting for staff.`,
    meta: reasonKey ? reasonKey.toUpperCase() : "CALL",
    href: "/dashboard/calls",
    createdAt: c.createdAt || new Date().toISOString(),
  };
}

function formatFeedbackAlert(f: FeedbackLite): LiveAlert {
  const table = f.tableLabel?.trim() || "Table";
  const rating = f.rating || 1;
  const who = f.guestName?.trim() || "Guest";
  const comment = f.comment?.trim();

  return {
    key: `feedback:${f.id}`,
    kind: "feedback",
    title: `Low rating (${rating}★) · ${table}`,
    summary: comment
      ? `“${comment.slice(0, 80)}${comment.length > 80 ? "…" : ""}”`
      : `${who} left a ${rating}-star rating`,
    detail: comment
      ? `${who} at ${table}: “${comment}” — open Feedback to follow up or send an apology coupon.`
      : `${who} at ${table} rated their visit ${rating}/5. Check in while they're still here.`,
    meta: `${rating}★ ALERT`,
    href: "/dashboard/feedback",
    createdAt: f.createdAt || new Date().toISOString(),
  };
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

type ActiveNodes = {
  master: GainNode;
  oscillators: OscillatorNode[];
};

/**
 * Module-level singleton buzzer so React StrictMode, Fast Refresh, or route
 * transitions can never leak a second interval or leave oscillators ringing.
 */
const buzzer = {
  ctx: null as AudioContext | null,
  timer: null as ReturnType<typeof setInterval> | null,
  active: false,
  kind: "order" as "order" | "call",
  liveNodes: new Set<ActiveNodes>(),

  getContext(): AudioContext | null {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    if (!this.ctx || this.ctx.state === "closed") {
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    return this.ctx;
  },

  killInFlight() {
    this.liveNodes.forEach((entry) => {
      try {
        const t = this.ctx?.currentTime ?? 0;
        entry.master.gain.cancelScheduledValues(t);
        entry.master.gain.setValueAtTime(0, t);
        entry.master.disconnect();
      } catch {
        /* ignore */
      }
      for (const osc of entry.oscillators) {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          /* ignore */
        }
      }
    });
    this.liveNodes.clear();
  },

  playOnce(kind: "order" | "call", onBlocked?: (blocked: boolean) => void) {
    if (!this.active) return;
    const ctx = this.getContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
      ctx
        .resume()
        .then(() => {
          onBlocked?.(false);
          if (this.active) this.scheduleCycle(ctx, kind);
        })
        .catch(() => onBlocked?.(true));
      return;
    }
    onBlocked?.(false);
    this.scheduleCycle(ctx, kind);
  },

  scheduleCycle(ctx: AudioContext, kind: "order" | "call") {
    if (!this.active || ctx.state !== "running") return;
    this.killInFlight();

    const now = ctx.currentTime + 0.01;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.32, now);
    master.connect(ctx.destination);

    const oscillators: OscillatorNode[] = [];
    const entry: ActiveNodes = { master, oscillators };
    this.liveNodes.add(entry);

    const tone = (
      freq: number,
      startOffset: number,
      duration: number,
      type: OscillatorType,
      peak: number
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peak, now + startOffset + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
      oscillators.push(osc);
    };

    if (kind === "call") {
      tone(1046.5, 0.0, 0.14, "sine", 0.55);
      tone(261.63, 0.0, 0.14, "sawtooth", 0.14);
      tone(1318.5, 0.15, 0.14, "sine", 0.6);
      tone(261.63, 0.15, 0.14, "sawtooth", 0.14);
      tone(1567.98, 0.3, 0.28, "sine", 0.58);
    } else {
      tone(880, 0.0, 0.17, "sine", 0.55);
      tone(220, 0.0, 0.17, "triangle", 0.24);
      tone(1174.66, 0.18, 0.18, "sine", 0.58);
      tone(293.66, 0.18, 0.18, "triangle", 0.22);
      tone(1318.51, 0.37, 0.32, "sine", 0.52);
    }

    const last = oscillators[oscillators.length - 1];
    if (last) {
      last.onended = () => {
        this.liveNodes.delete(entry);
        try {
          master.disconnect();
        } catch {
          /* ignore */
        }
      };
    }

    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([190, 90, 190]);
      }
    } catch {
      /* ignore */
    }
  },

  start(kind: "order" | "call", onBlocked?: (blocked: boolean) => void) {
    this.stopTimerOnly();
    this.active = true;
    this.kind = kind;
    this.playOnce(kind, onBlocked);
    this.timer = setInterval(
      () => {
        if (!this.active) {
          this.stop();
          return;
        }
        this.playOnce(this.kind, onBlocked);
      },
      kind === "call" ? 2100 : 2350
    );
  },

  stopTimerOnly() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  stop() {
    this.active = false;
    this.stopTimerOnly();
    this.killInFlight();
    if (this.ctx && this.ctx.state === "running") {
      this.ctx.suspend().catch(() => {});
    }
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(0);
      }
    } catch {
      /* ignore */
    }
  },

  unlock(onBlocked?: (blocked: boolean) => void): boolean {
    const ctx = this.getContext();
    if (!ctx) return false;
    if (ctx.state === "running") {
      onBlocked?.(false);
      return true;
    }
    ctx
      .resume()
      .then(() => {
        onBlocked?.(false);
        if (this.active) {
          this.scheduleCycle(ctx, this.kind);
        } else if (ctx.state === "running") {
          ctx.suspend().catch(() => {});
        }
      })
      .catch(() => onBlocked?.(true));
    return false;
  },
};

export function LiveAlertCenter({ currency }: { currency: string }) {
  const { ready, can } = useAccess();
  const canOrders = ready && can("orders.view");
  const canCalls = ready && can("calls.view");
  const canFeedback = ready && can("feedback.view");

  const [alerts, setAlerts] = useState<LiveAlert[]>([]);
  const [hovered, setHovered] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const hydratedRef = useRef(false);
  const seenRef = useRef<Set<string>>(new Set());
  const seededOrdersRef = useRef(false);
  const seededCallsRef = useRef(false);
  const seededFeedbackRef = useRef(false);
  const currencyRef = useRef(currency);
  currencyRef.current = currency;

  useEffect(() => {
    const savedSeen = readSeen();
    const saved = readAlerts();
    for (const a of saved) savedSeen.add(a.key);
    seenRef.current = savedSeen;
    if (saved.length > 0) setAlerts(saved);
    hydratedRef.current = true;
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    writeAlerts(alerts);
  }, [alerts]);

  // Unlock browser Web Audio on the first staff interaction anywhere in the dashboard.
  useEffect(() => {
    const unlock = () => {
      if (buzzer.unlock(setAudioBlocked)) {
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("keydown", unlock);
      }
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // Trigger continuous buzzing loop while any alert remains unacknowledged.
  const activeAlert = alerts[0] || null;
  const activeKey = activeAlert?.key || "";
  const activeKind = activeAlert?.kind || "order";

  useEffect(() => {
    if (!activeKey) {
      buzzer.stop();
      return;
    }
    buzzer.start(activeKind === "order" ? "order" : "call", setAudioBlocked);
    return () => {
      buzzer.stop();
    };
  }, [activeKey, activeKind]);

  const enqueueAlert = useCallback((next: LiveAlert) => {
    if (seenRef.current.has(next.key)) return;
    seenRef.current.add(next.key);
    writeSeen(seenRef.current);
    setAlerts((prev) => {
      if (prev.some((a) => a.key === next.key)) return prev;
      return [...prev, next];
    });
  }, []);

  // Poll baseline + safety fallback so no order or call is ever missed even if WS drops.
  const pollNow = useCallback(async () => {
    const token = staffToken();
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}` };

    if (canOrders) {
      try {
        const res = await fetch(`${API}/api/orders`, { headers });
        if (res.ok) {
          const list = (await res.json()) as OrderLite[];
          if (Array.isArray(list)) {
            if (!seededOrdersRef.current) {
              // First baseline: mark existing orders as seen so historical orders don't false-alarm.
              for (const o of list) {
                if (o.id) seenRef.current.add(`order:${o.id}`);
              }
              writeSeen(seenRef.current);
              seededOrdersRef.current = true;
            } else {
              for (const o of list) {
                if (o.id && o.status === "new" && !seenRef.current.has(`order:${o.id}`)) {
                  enqueueAlert(formatOrderAlert(o, currencyRef.current));
                }
              }
            }
          }
        }
      } catch {
        /* retry next tick */
      }
    }

    if (canCalls) {
      try {
        const res = await fetch(`${API}/api/calls`, { headers });
        if (res.ok) {
          const data = (await res.json()) as { calls?: CallLite[] };
          const list = Array.isArray(data?.calls) ? data.calls : [];
          if (!seededCallsRef.current) {
            for (const c of list) {
              if (c.id) seenRef.current.add(`call:${c.id}`);
            }
            writeSeen(seenRef.current);
            seededCallsRef.current = true;
          } else {
            for (const c of list) {
              if (c.id && c.status === "open" && !seenRef.current.has(`call:${c.id}`)) {
                enqueueAlert(formatCallAlert(c));
              }
            }
          }
        }
      } catch {
        /* retry next tick */
      }
    }

    if (canFeedback) {
      try {
        const res = await fetch(`${API}/api/feedback`, { headers });
        if (res.ok) {
          const list = (await res.json()) as FeedbackLite[];
          if (Array.isArray(list)) {
            if (!seededFeedbackRef.current) {
              for (const f of list) {
                if (f.id) seenRef.current.add(`feedback:${f.id}`);
              }
              writeSeen(seenRef.current);
              seededFeedbackRef.current = true;
            } else {
              for (const f of list) {
                if (
                  f.id &&
                  f.private &&
                  f.status !== "seen" &&
                  !seenRef.current.has(`feedback:${f.id}`)
                ) {
                  enqueueAlert(formatFeedbackAlert(f));
                }
              }
            }
          }
        }
      } catch {
        /* retry next tick */
      }
    }
  }, [canOrders, canCalls, canFeedback, enqueueAlert]);

  useEffect(() => {
    if (!canOrders && !canCalls && !canFeedback) return;
    const token = staffToken();
    if (!token) return;

    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 1500;

    void pollNow();
    const pollTimer = window.setInterval(() => void pollNow(), 4000);

    const connect = () => {
      if (closed) return;
      const t = staffToken();
      if (!t) return;
      try {
        ws = new WebSocket(`${API.replace(/^http/, "ws")}/api/ws?token=${encodeURIComponent(t)}`);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        retryDelay = 1500;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { type?: string; data?: unknown };
          if (!msg?.type) return;
          window.dispatchEvent(new CustomEvent("nibbl:live", { detail: msg }));

          if (msg.type === "orders.changed" && canOrders) {
            const o = msg.data as OrderLite | undefined;
            if (o?.id && o.status === "new") {
              seededOrdersRef.current = true;
              enqueueAlert(formatOrderAlert(o, currencyRef.current));
            }
          } else if (msg.type === "calls.changed" && canCalls) {
            const c = msg.data as CallLite | undefined;
            if (c?.id && c.status === "open") {
              seededCallsRef.current = true;
              enqueueAlert(formatCallAlert(c));
            }
          } else if (msg.type === "feedback.created" && canFeedback) {
            const f = msg.data as FeedbackLite | undefined;
            if (f?.id && f.private) {
              seededFeedbackRef.current = true;
              enqueueAlert(formatFeedbackAlert(f));
            }
          }
        } catch {
          /* ignore malformed frames */
        }
      };

      ws.onclose = () => {
        if (!closed) scheduleReconnect();
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          /* ignore */
        }
      };
    };

    const scheduleReconnect = () => {
      if (closed) return;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryDelay = Math.min(retryDelay * 1.6, 8000);
        connect();
      }, retryDelay);
    };

    connect();

    return () => {
      closed = true;
      window.clearInterval(pollTimer);
      if (retryTimer) clearTimeout(retryTimer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [canOrders, canCalls, canFeedback, pollNow, enqueueAlert]);

  const acknowledgeCurrent = useCallback(() => {
    // Stop any currently playing tone immediately on click.
    buzzer.stop();
    setAlerts((prev) => {
      const [first, ...rest] = prev;
      if (first) {
        seenRef.current.add(first.key);
        writeSeen(seenRef.current);
      }
      writeAlerts(rest);
      return rest;
    });
    setExpanded(false);
    setHovered(false);
  }, []);

  const acknowledgeAll = useCallback(() => {
    buzzer.stop();
    setAlerts((prev) => {
      for (const a of prev) seenRef.current.add(a.key);
      writeSeen(seenRef.current);
      writeAlerts([]);
      return [];
    });
    setExpanded(false);
    setHovered(false);
  }, []);

  if (!activeAlert) return null;

  const extraCount = alerts.length - 1;
  const showDetails = hovered || expanded;
  const alertPhotos = (activeAlert.items || [])
    .map((it) => it.photoUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 3);

  return (
    <div
      className="dash-buzz-dock"
      role="alertdialog"
      aria-live="assertive"
      aria-label={activeAlert.title}
    >
      <div
        className="dash-buzz"
        data-kind={activeAlert.kind}
        data-hovered={showDetails || undefined}
        data-stacked={extraCount > 0 || undefined}
        onMouseEnter={() => {
          setHovered(true);
          if (audioBlocked) buzzer.unlock(setAudioBlocked);
        }}
        onMouseLeave={() => setHovered(false)}
      >
        <div
          className="dash-buzz-main"
          onClick={() => {
            if (audioBlocked) buzzer.unlock(setAudioBlocked);
            setExpanded((v) => !v);
          }}
        >
          <span className="dash-buzz-icon" aria-hidden="true">
            <span className="dash-buzz-pulse" />
            {activeAlert.kind === "order" ? (
              <IconOrders size={18} />
            ) : activeAlert.kind === "feedback" ? (
              <IconChat size={18} />
            ) : (
              <IconBell size={18} />
            )}
          </span>

          <div className="dash-buzz-copy">
            <div className="dash-buzz-kicker">
              <span className="dash-buzz-dot" aria-hidden="true" />
              <span>
                {activeAlert.kind === "order"
                  ? "Live order"
                  : activeAlert.kind === "feedback"
                    ? "Guest feedback"
                    : "Waiter call"}
              </span>
              <span className="dash-buzz-sep" aria-hidden="true">
                ·
              </span>
              <span>{activeAlert.meta}</span>
              {extraCount > 0 ? <span className="dash-buzz-count">+{extraCount} more</span> : null}
            </div>
            <p className="dash-buzz-title">{activeAlert.title}</p>
            <div className="mt-0.5 flex items-center gap-2">
              <p className="dash-buzz-sub">{activeAlert.summary}</p>
              {alertPhotos.length > 0 ? (
                <div className="flex shrink-0 items-center -space-x-1.5" aria-hidden="true">
                  {alertPhotos.map((u, idx) => (
                    <img
                      key={`${u}-${idx}`}
                      src={u}
                      alt=""
                      width={24}
                      height={24}
                      className="h-6 w-6 rounded-full border-2 border-[#0b1f33] object-cover"
                    />
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            className="dash-buzz-ok"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              acknowledgeCurrent();
            }}
          >
            <IconCheck size={15} />
            <span>Okay</span>
          </button>
        </div>

        <div className="dash-buzz-drawer" data-open={showDetails || undefined}>
          <div className="dash-buzz-drawer-inner">
            {activeAlert.kind === "order" && activeAlert.items && activeAlert.items.length > 0 ? (
              <ul className="mb-2.5 grid gap-1.5">
                {activeAlert.items.slice(0, 4).map((it, idx) => (
                  <li
                    key={`${it.name}-${idx}`}
                    className="flex items-center gap-2.5 rounded-xl bg-white/8 px-2.5 py-1.5 text-[12.5px] text-white/90"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/10 text-white/60">
                      {it.photoUrl ? (
                        <img
                          src={it.photoUrl}
                          alt={it.name}
                          width={32}
                          height={32}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <IconImage size={14} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">
                      <span className="mr-1.5 font-mono text-[11.5px] font-bold text-lime">
                        {it.qty}×
                      </span>
                      {it.name}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dash-buzz-detail">{activeAlert.detail}</p>
            )}
            <div className="dash-buzz-actions">
              <Link href={activeAlert.href} className="dash-buzz-jump">
                <span>
                  {activeAlert.kind === "order"
                    ? "Open Orders"
                    : activeAlert.kind === "feedback"
                      ? "Open Feedback"
                      : "Open Calls"}
                </span>
                <IconArrowRight size={14} />
              </Link>
              {extraCount > 0 ? (
                <button
                  type="button"
                  className="dash-buzz-ok-all"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    acknowledgeAll();
                  }}
                >
                  Okay all ({alerts.length})
                </button>
              ) : null}
              {audioBlocked ? (
                <button
                  type="button"
                  className="dash-buzz-sound"
                  onClick={(e) => {
                    e.stopPropagation();
                    buzzer.unlock(setAudioBlocked);
                  }}
                >
                  Enable sound
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
