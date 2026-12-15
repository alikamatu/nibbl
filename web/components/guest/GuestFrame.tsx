"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { Mark } from "@/components/home/Visuals";
import { Alert, Button, Checkbox, Field, Input, Sheet, useToast } from "@/components/ui";
import { IconBell, IconCheck, IconChevronRight, IconPlus } from "@/components/ui/icons";
import { api, loadGuest, saveGuest } from "@/lib/api";
import { buildGuestThemeVars, resolveBrandTheme, type BrandSurface } from "@/lib/brandTheme";
import { API, money } from "@/lib/format";
import type { DayHours, Socials } from "@/lib/profile";
import "./guest.css";

export type Line = {
  id: string;
  itemId: string;
  name: string;
  photoUrl?: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  modifiers: { name: string; price: number; groupId?: string; optionId?: string }[];
};
export type ItemPhoto = { id: string; url: string };
export type Item = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  photoUrl: string;
  photos?: ItemPhoto[];
  soldOut: boolean;
  trackStock?: boolean;
  dailyStock?: number;
  stockRemaining?: number;
  lowStockAt?: number;
  modifiers: {
    id: string;
    name: string;
    required: boolean;
    max: number;
    options: {
      id: string;
      name: string;
      price: number;
      photoUrl?: string;
      soldOut?: boolean;
    }[];
  }[];
};
export type TableOrder = {
  id: string;
  number: string;
  status: string;
  paymentStatus: string;
  total: number;
  createdAt: string;
  updatedAt?: string;
  lines: Line[];
};

export type MenuData = {
  restaurant: {
    id: string;
    name: string;
    address: string;
    phone?: string;
    timezone?: string;
    currency?: string;
    googleReviewUrl?: string;
    serviceChargeBps: number;
    taxBps: number;
    taxLabel: string;
    welcomePercent: number;
    logoUrl?: string;
    coverUrl?: string;
    brandColor?: string;
    brandAccent?: string;
    brandSurface?: BrandSurface;
    description?: string;
    contactEmail?: string;
    whatsapp?: string;
    website?: string;
    mapsUrl?: string;
    socials?: Socials;
    hours?: DayHours[];
  };
  branch?: {
    id: string;
    name: string;
    address?: string;
    city?: string;
    landmark?: string;
    phone?: string;
    whatsapp?: string;
    email?: string;
    managerName?: string;
    mapsUrl?: string;
    googleReviewUrl?: string;
    timezone?: string;
    hours?: DayHours[];
    paused?: boolean;
  };
  table: { id: string; label: string; token: string };
  categories: { id: string; name: string }[];
  items: Item[];
  cart: { lines: Line[] };
  orders?: TableOrder[];
  servingLabel?: string;
  nextSchedule?: { id: string; name: string; startsAt: string } | null;
  guest?: {
    id: string;
    name: string;
    phone?: string;
    email?: string;
    streak: number;
    streakGoal: number;
    streakUnlocked: boolean;
    usual: Line[];
    coupons: { code: string; offer: string; terms: string }[];
  } | null;
};

type Ctx = {
  token: string;
  data: MenuData | null;
  error: string;
  reload: () => Promise<void>;
  guestToken: string;
};
const GuestCtx = createContext<Ctx>({
  token: "",
  data: null,
  error: "",
  reload: async () => {},
  guestToken: "",
});
export function useGuest() {
  return useContext(GuestCtx);
}

export function GuestFrame({ children }: { children: React.ReactNode }) {
  const params = useParams<{ token: string }>();
  const path = usePathname();
  const token = params.token;
  const [data, setData] = useState<MenuData | null>(null);
  const [error, setError] = useState("");
  const [guestToken, setGuestToken] = useState("");
  const [scrolled, setScrolled] = useState(false);

  async function reload() {
    const saved = loadGuest(token);
    const tok = saved?.token || "";
    setGuestToken(tok);
    try {
      const menu = await api<MenuData>(`/api/t/${token}`, { token: tok });
      setData(menu);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    }
  }

  useEffect(() => {
    void reload();
    const t = setInterval(() => void reload(), 4000);
    let ws: WebSocket | null = null;
    let closed = false;
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    const connect = () => {
      if (closed || !token) return;
      try {
        ws = new WebSocket(
          `${API.replace(/^http/, "ws")}/api/ws?token=${encodeURIComponent(token)}`
        );
        ws.onmessage = () => void reload();
        ws.onclose = () => {
          if (!closed) reconnect = setTimeout(connect, 5000);
        };
        ws.onerror = () => ws?.close();
      } catch {
        /* fallback polling handles updates */
      }
    };
    connect();
    return () => {
      closed = true;
      clearInterval(t);
      if (reconnect) clearTimeout(reconnect);
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.documentElement.style.setProperty("--toast-offset", "84px");
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.documentElement.style.removeProperty("--toast-offset");
    };
  }, []);

  const count = data?.cart.lines.reduce((n, l) => n + l.qty, 0) || 0;
  const tableOrders = data?.orders || [];
  const activeOrders = tableOrders.filter(
    (o) => o.status !== "served" || o.paymentStatus !== "paid"
  );
  const onCart = path.endsWith("/cart");
  const onOrder = path.includes("/order/");
  // The item page has its own add-to-order bar in the same spot.
  const onItem = path.includes("/item/");
  const resolvedTheme = resolveBrandTheme(data?.restaurant);
  const themeStyle = buildGuestThemeVars(data?.restaurant);

  return (
    <GuestCtx.Provider value={{ token, data, error, reload, guestToken }}>
      <div className="guest" data-surface={resolvedTheme.surface} style={themeStyle}>
        <div className="guest-col">
          <header className="guest-top" data-scrolled={scrolled || undefined}>
            <Link href={`/t/${token}`} className="flex min-w-0 items-center gap-2.5">
              {data?.restaurant.logoUrl ? (
                <img
                  src={data.restaurant.logoUrl}
                  alt=""
                  width={28}
                  height={28}
                  className="h-7 w-7 shrink-0 rounded-[8px] object-cover shadow-[0_1px_2px_rgba(11,31,51,0.12)]"
                />
              ) : (
                <Mark className="h-7 w-7 shrink-0" />
              )}
              <span className="truncate text-[15px] font-semibold">
                {data?.restaurant.name || "Nibbl"}
              </span>
            </Link>
            <span
              className="u-badge guest-table-pill !h-8 !px-3 !text-[13px]"
              aria-label={`Table ${data?.table.label || ""}`}
            >
              {data?.table.label || "Table"}
            </span>
          </header>
          <main id="main" className="guest-main">
            <div key={path} className="u-enter">
              {children}
            </div>
          </main>
          <nav className="guest-bar" aria-label="Table actions" hidden={onItem}>
            <CallButton token={token} />
            {onCart || (onOrder && count === 0) ? (
              <Link href={`/t/${token}`} className="u-btn u-btn-dark u-btn-lg flex-[1.4]">
                <span>Back to menu</span>
              </Link>
            ) : (
              <Link href={`/t/${token}/cart`} className="u-btn u-btn-primary u-btn-lg flex-[1.4]">
                <span>
                  {count
                    ? "View order"
                    : activeOrders.some((o) => o.status === "awaiting_payment")
                      ? "Finish payment"
                      : activeOrders.length
                        ? "Track order"
                        : "Order"}
                </span>
                {count ? (
                  <span
                    key={`c-${count}`}
                    className="guest-count u-bump"
                    aria-label={`${count} items`}
                  >
                    {count}
                  </span>
                ) : activeOrders.length ? (
                  <span
                    key={`o-${activeOrders.length}`}
                    className="guest-count u-bump"
                    aria-label={`${activeOrders.length} active orders`}
                  >
                    {activeOrders.length}
                  </span>
                ) : null}
              </Link>
            )}
          </nav>
        </div>
      </div>
    </GuestCtx.Provider>
  );
}

const reasons = [
  { id: "water", label: "Water", hint: "A jug for the table" },
  { id: "bill", label: "The bill", hint: "Ready to pay" },
  { id: "help", label: "A hand", hint: "Anything else" },
];

function CallButton({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  async function send(reason: string) {
    setBusy(reason);
    setErr("");
    try {
      const res = await api<{ message: string }>(`/api/t/${token}/calls`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setMsg(res.message || "Someone's on the way.");
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "That didn't go through. Please try again, or wave to a waiter."
      );
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      <Button
        variant="soft"
        size="lg"
        className="flex-1"
        leading={<IconBell size={20} />}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          setMsg("");
          setErr("");
        }}
      >
        Call
      </Button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={msg ? undefined : "What do you need?"}
        srTitle="Call a waiter"
        description={msg ? undefined : "A waiter gets it on their screen straight away."}
        variant="sheet"
      >
        {msg ? (
          <div className="grid justify-items-center gap-4 pb-2 pt-4 text-center" role="status">
            <span className="u-check-badge">
              <IconCheck size={30} strokeWidth={2.4} />
            </span>
            <p className="font-heading text-[24px] font-bold leading-tight tracking-tight">{msg}</p>
            <Button variant="dark" size="lg" block onClick={() => setOpen(false)} data-autofocus>
              Done
            </Button>
          </div>
        ) : (
          <div className="grid gap-2.5 pb-2">
            {err ? <Alert tone="error">{err}</Alert> : null}
            {reasons.map((r) => (
              <button
                key={r.id}
                type="button"
                className="u-choice u-card-choice text-left"
                disabled={!!busy}
                onClick={() => send(r.id)}
              >
                <span className="u-choice-text">
                  <span className="font-semibold">{r.label}</span>
                  <span className="u-choice-desc">{r.hint}</span>
                </span>
                {busy === r.id ? (
                  <span className="u-spinner text-scan" aria-hidden="true" />
                ) : (
                  <IconChevronRight size={18} className="text-slate" />
                )}
              </button>
            ))}
          </div>
        )}
      </Sheet>
    </>
  );
}

export function Welcome() {
  const { data, token, reload } = useGuest();
  const [phone, setPhone] = useState("");
  const [regOpen, setRegOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  if (!data) return null;
  const guest = data.guest;
  async function recognise(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim()) return;
    setBusy(true);
    setNote("");
    try {
      const res = await api<{ known: boolean; token?: string; guest?: { name: string } }>(
        `/api/t/${token}/recognise`,
        { method: "POST", body: JSON.stringify({ phone }) }
      );
      if (res.known && res.token) {
        saveGuest(token, res.token, res.guest?.name || "");
        setRegOpen(false);
        await reload();
      } else {
        setRegOpen(true);
        setNote("");
      }
    } catch {
      setNote("That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function register(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim() && !email.trim()) {
      setNote("Add a phone number or email address.");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const res = await api<{ token: string; guest?: { name: string } }>(
        `/api/t/${token}/register`,
        {
          method: "POST",
          body: JSON.stringify({ name: name.trim(), phone, email, consent }),
        }
      );
      saveGuest(token, res.token, res.guest?.name || name.trim());
      setRegOpen(false);
      await reload();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const r = data.restaurant;
  const brandHeader = (
    <>
      {r.coverUrl ? (
        <div className="guest-cover">
          <img src={r.coverUrl} alt="" decoding="async" fetchPriority="high" />
        </div>
      ) : null}
      <div className={r.coverUrl ? "guest-brand-row" : "flex items-center gap-3 pt-2"}>
        {r.logoUrl ? (
          <img
            src={r.logoUrl}
            alt={`${r.name} logo`}
            width={60}
            height={60}
            decoding="async"
            fetchPriority="high"
            className={
              r.coverUrl
                ? "guest-logo-ring h-[60px] w-[60px] shrink-0 rounded-[18px] bg-white object-cover"
                : "h-14 w-14 shrink-0 rounded-[16px] bg-white object-cover shadow-[var(--ui-shadow-1)]"
            }
          />
        ) : null}
        <div className="min-w-0">
          <p className="label text-scan">{guest?.name ? "Welcome back" : data.table.label}</p>
        </div>
      </div>
    </>
  );

  if (guest?.name) {
    return (
      <div>
        {brandHeader}
        <h1 className="guest-title mt-2">Hello again, {guest.name}.</h1>
        {r.description ? (
          <p className="mt-1.5 text-[15px] text-slate">{r.description}</p>
        ) : (
          <p className="mt-2 text-[17px] text-slate">The usual?</p>
        )}
        {guest.streakUnlocked ? (
          <p className="guest-table-pill mt-3 inline-flex rounded-full px-3 py-1.5 text-sm font-semibold">
            A bigger thank-you is saved for you.
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div>
      {brandHeader}
      <h1 className="guest-title mt-2">Welcome to {r.name}.</h1>
      {r.description ? <p className="mt-2 text-[16px] text-slate">{r.description}</p> : null}
      <form onSubmit={recognise} className="mt-5 flex gap-2">
        <Input
          aria-label="Your phone number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="Been before? Your number"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          wrapClassName="flex-1"
          soft
        />
        <Button type="submit" variant="dark" loading={busy} disabled={!phone.trim()}>
          Find me
        </Button>
      </form>
      {regOpen ? (
        <form onSubmit={register} className="u-surface mt-3 grid gap-3 p-4" noValidate>
          <div>
            <p className="font-heading text-[16px] font-bold">New here? Save your details</p>
            <p className="mt-0.5 text-[13px] text-slate">
              We&apos;ll remember you on future visits and send your digital receipts.
            </p>
          </div>
          <Field label="Your name">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ama Mensah"
              autoComplete="name"
              maxLength={80}
            />
          </Field>
          <Field label="Email for receipts" optional>
            <Input
              type="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ama@example.com"
              autoComplete="email"
            />
          </Field>
          <Checkbox
            checked={consent}
            onChange={setConsent}
            label={`Yes, ${r.name} can send me offers and updates.`}
          />
          <div className="flex gap-2 pt-1">
            <Button type="submit" variant="dark" className="flex-1" loading={busy}>
              Save &amp; continue
            </Button>
            <Button
              type="button"
              variant="soft"
              disabled={busy}
              onClick={() => {
                setRegOpen(false);
                setNote("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      {note ? (
        <p className="u-hint mt-2" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}

export function ActiveOrdersBanner() {
  const { data, token } = useGuest();
  const orders = (data?.orders || []).filter(
    (o) => o.status !== "served" || o.paymentStatus !== "paid"
  );
  if (!orders.length) return null;
  const latest = orders[0];
  const statusText: Record<string, string> = {
    awaiting_payment: "Awaiting payment",
    new: "Order received",
    preparing: "Being prepared",
    ready: "Ready to serve",
    served: "Served",
  };
  const label = statusText[latest.status] || "Active order";
  const href = orders.length === 1 ? `/t/${token}/order/${latest.id}` : `/t/${token}/cart`;
  const awaiting = latest.status === "awaiting_payment";
  const unpaid = latest.paymentStatus !== "paid";
  return (
    <Link
      href={href}
      className="guest-accent-card mt-5 flex items-center justify-between gap-3 rounded-[22px] px-4 py-3.5 transition active:scale-[0.99]"
    >
      <div className="min-w-0">
        <p className="label guest-accent-kicker">
          {orders.length > 1
            ? `${orders.length} active orders at ${data?.table.label || "your table"}`
            : `${latest.number || "Your order"} · ${label}`}
        </p>
        <p className="mt-0.5 truncate text-[14px] font-semibold">
          {awaiting
            ? `${money(latest.total, data?.restaurant.currency)} · Tap to pay and send order`
            : unpaid
              ? `${money(latest.total, data?.restaurant.currency)} · Tap to track or pay`
              : `${money(latest.total, data?.restaurant.currency)} · Paid · Tap to view`}
        </p>
      </div>
      <IconChevronRight size={18} className="shrink-0 opacity-80" />
    </Link>
  );
}

export function UsualCard() {
  const { data, token, reload, guestToken } = useGuest();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const usual = data?.guest?.usual || [];
  if (!usual.length) return null;
  const total = usual.reduce((n, l) => n + l.lineTotal, 0);
  async function add() {
    setBusy(true);
    try {
      await api(`/api/t/${token}/cart/usual`, { method: "POST", token: guestToken, body: "{}" });
      await reload();
      toast.success("Your usual is in the order.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="guest-accent-card mt-6 overflow-hidden rounded-[28px] p-5">
      <p className="label guest-accent-kicker">The usual</p>
      <ul className="mt-3 grid gap-1 text-[16px]">
        {usual.map((l) => (
          <li key={l.id} className="flex gap-2">
            <span className="guest-accent-muted w-6 shrink-0 font-mono text-[13px] leading-6">
              {l.qty}×
            </span>
            <span className="min-w-0">{l.name}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="money text-[15px]">{money(total, data?.restaurant.currency)}</span>
        <Button
          className="guest-accent-btn"
          loading={busy}
          onClick={add}
          leading={<IconPlus size={18} />}
        >
          Add to order
        </Button>
      </div>
    </section>
  );
}

export { money };
