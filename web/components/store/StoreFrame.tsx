"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Item } from "@/components/guest/GuestFrame";
import { Mark } from "@/components/home/Visuals";
import { IconClock } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { buildGuestThemeVars, resolveBrandTheme } from "@/lib/brandTheme";
import { money } from "@/lib/format";
import type { LatLng } from "@/lib/geo";
import "@/components/guest/guest.css";

export type StoreBranch = {
  id: string;
  name: string;
  address: string;
  landmark?: string;
  phone?: string;
  mapsUrl?: string;
  location?: LatLng | null;
  delivers: boolean;
  maxKm?: number;
  accepting: boolean;
  reason?: string;
  slots?: string[];
  state: { open: boolean; alwaysOpen: boolean; closesAt?: string; opensAt?: string };
};

export type StoreData = {
  restaurant: {
    id: string;
    name: string;
    slug: string;
    currency: string;
    logoUrl?: string;
    coverUrl?: string;
    description?: string;
    brandColor?: string;
    brandAccent?: string;
    brandSurface?: string;
    taxLabel?: string;
  };
  branches: StoreBranch[];
  pickup: boolean;
  delivery: boolean;
  prepMinutes: number;
  minOrder: number;
  allowLater: boolean;
  paused: boolean;
  instructions?: string;
  addressSearch: boolean;
  categories: { id: string; name: string }[];
  items: Item[];
  servingLabel?: string;
};

export type BasketLine = {
  key: string;
  itemId: string;
  name: string;
  photoUrl?: string;
  qty: number;
  /** Price per unit with options, for display; the server prices the order. */
  unitPrice: number;
  modifiers: { groupId: string; optionId: string; name: string; price: number }[];
};

export type Mode = "pickup" | "delivery";

/** Where a delivery goes, kept with the basket. */
export type DeliveryPlace = { label: string; location: LatLng };

type Ctx = {
  slug: string;
  data: StoreData | null;
  error: string;
  lines: BasketLine[];
  add: (l: Omit<BasketLine, "key">) => void;
  setQty: (key: string, qty: number) => void;
  remove: (key: string) => void;
  clear: () => void;
  mode: Mode;
  setMode: (m: Mode) => void;
  place: DeliveryPlace | null;
  setPlace: (p: DeliveryPlace | null) => void;
  reload: () => Promise<void>;
};

const StoreCtx = createContext<Ctx | null>(null);

export function useStore() {
  const ctx = useContext(StoreCtx);
  if (!ctx) throw new Error("useStore needs <StoreFrame>");
  return ctx;
}

const storeKey = (slug: string) => `nibbl.store.${slug}`;

function load(slug: string): { lines: BasketLine[]; mode?: Mode; place?: DeliveryPlace | null } {
  try {
    return JSON.parse(localStorage.getItem(storeKey(slug)) || "null") || { lines: [] };
  } catch {
    return { lines: [] };
  }
}

export function StoreFrame({ children }: { children: React.ReactNode }) {
  const { slug } = useParams<{ slug: string }>();
  const path = usePathname();
  const [data, setData] = useState<StoreData | null>(null);
  const [error, setError] = useState("");
  const [lines, setLines] = useState<BasketLine[]>([]);
  const [mode, setModeState] = useState<Mode>("pickup");
  const [place, setPlaceState] = useState<DeliveryPlace | null>(null);
  const [ready, setReady] = useState(false);

  const reload = useCallback(async () => {
    try {
      const d = await api<StoreData>(`/api/s/${encodeURIComponent(slug)}`);
      setData(d);
      setError("");
      setModeState((m) =>
        m === "delivery" && !d.delivery ? "pickup" : m === "pickup" && !d.pickup ? "delivery" : m
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "This page didn't open. Try again.");
    }
  }, [slug]);

  useEffect(() => {
    const saved = load(slug);
    setLines(saved.lines || []);
    if (saved.mode) setModeState(saved.mode);
    if (saved.place) setPlaceState(saved.place);
    setReady(true);
    void reload();
  }, [slug, reload]);

  useEffect(() => {
    if (!ready) return;
    localStorage.setItem(storeKey(slug), JSON.stringify({ lines, mode, place }));
  }, [slug, lines, mode, place, ready]);

  const ctx = useMemo<Ctx>(
    () => ({
      slug,
      data,
      error,
      lines,
      add: (l) =>
        setLines((cur) => {
          // Same dish with the same options adds to the existing line.
          const sig = (x: Omit<BasketLine, "key">) =>
            x.itemId +
            "|" +
            x.modifiers
              .map((m) => m.optionId)
              .sort()
              .join(",");
          const i = cur.findIndex((c) => sig(c) === sig(l));
          if (i >= 0)
            return cur.map((c, j) => (j === i ? { ...c, qty: Math.min(20, c.qty + l.qty) } : c));
          return [...cur, { ...l, key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }];
        }),
      setQty: (key, qty) =>
        setLines((cur) =>
          cur.map((c) => (c.key === key ? { ...c, qty: Math.max(1, Math.min(20, qty)) } : c))
        ),
      remove: (key) => setLines((cur) => cur.filter((c) => c.key !== key)),
      clear: () => setLines([]),
      mode,
      setMode: setModeState,
      place,
      setPlace: setPlaceState,
      reload,
    }),
    [slug, data, error, lines, mode, place, reload]
  );

  const theme = resolveBrandTheme(data?.restaurant);
  const count = lines.reduce((n, l) => n + l.qty, 0);
  const total = lines.reduce((n, l) => n + l.unitPrice * l.qty, 0);
  const onMenu = path === `/order/${slug}`;
  const onTrack = path === `/order/${slug}/track`;

  return (
    <StoreCtx.Provider value={ctx}>
      <div
        className="guest"
        data-surface={theme.surface}
        style={buildGuestThemeVars(data?.restaurant)}
      >
        <div className="guest-col">
          <header className="guest-top">
            <Link href={`/order/${slug}`} className="flex min-w-0 items-center gap-2.5">
              {data?.restaurant.logoUrl ? (
                <img
                  src={data.restaurant.logoUrl}
                  alt=""
                  width={28}
                  height={28}
                  className="h-7 w-7 shrink-0 rounded-[8px] object-cover"
                />
              ) : (
                <Mark className="h-7 w-7 shrink-0" />
              )}
              <span className="truncate text-[15px] font-semibold">
                {data?.restaurant.name || "Order online"}
              </span>
            </Link>
            {!onTrack ? (
              <Link href={`/order/${slug}/track`} className="u-btn u-btn-soft u-btn-sm shrink-0">
                <IconClock size={15} />
                <span>Track order</span>
              </Link>
            ) : null}
          </header>
          <main id="main" className="guest-main">
            <div key={path} className="u-enter">
              {children}
            </div>
          </main>
          {onMenu && count > 0 ? (
            <nav className="guest-bar" aria-label="Basket">
              <Link
                href={`/order/${slug}/checkout`}
                className="u-btn u-btn-primary u-btn-lg flex-1"
              >
                <span>View basket</span>
                <span className="money ml-auto">{money(total, data?.restaurant.currency)}</span>
                <span key={count} className="guest-count u-bump" aria-label={`${count} items`}>
                  {count}
                </span>
              </Link>
            </nav>
          ) : null}
        </div>
      </div>
    </StoreCtx.Provider>
  );
}
