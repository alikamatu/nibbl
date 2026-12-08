"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import { api, loadGuest, saveGuest } from "@/lib/api";
import { money } from "@/lib/format";

export type Line = { id: string; itemId: string; name: string; qty: number; unitPrice: number; lineTotal: number; modifiers: { name: string; price: number; groupId?: string; optionId?: string }[] };
export type Item = { id: string; categoryId: string; name: string; description: string; price: number; photoUrl: string; soldOut: boolean; modifiers: { id: string; name: string; required: boolean; max: number; options: { id: string; name: string; price: number }[] }[] };
export type MenuData = {
  restaurant: { id: string; name: string; address: string; currency?: string; googleReviewUrl?: string; serviceChargeBps: number; taxBps: number; taxLabel: string; welcomePercent: number };
  table: { id: string; label: string; token: string };
  categories: { id: string; name: string }[];
  items: Item[];
  cart: { lines: Line[] };
  guest?: { id: string; name: string; streak: number; streakGoal: number; streakUnlocked: boolean; usual: Line[]; coupons: { code: string; offer: string; terms: string }[] } | null;
};

type Ctx = { token: string; data: MenuData | null; error: string; reload: () => Promise<void>; guestToken: string };
const GuestCtx = createContext<Ctx>({ token: "", data: null, error: "", reload: async () => {}, guestToken: "" });
export function useGuest() { return useContext(GuestCtx); }

export function GuestFrame({ children }: { children: React.ReactNode }) {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const [data, setData] = useState<MenuData | null>(null);
  const [error, setError] = useState("");
  const [guestToken, setGuestToken] = useState("");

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

  useEffect(() => { void reload(); const t = setInterval(() => void reload(), 4000); return () => clearInterval(t); }, [token]);

  const count = data?.cart.lines.reduce((n, l) => n + l.qty, 0) || 0;

  return (
    <GuestCtx.Provider value={{ token, data, error, reload, guestToken }}>
      <div className="min-h-screen bg-paper">
        <div className="relative mx-auto min-h-screen w-full max-w-[440px] bg-white">
          <header className="flex items-center justify-between px-5 pb-2 pt-5">
            <Logo className="h-7 w-auto" />
            <span className="label text-slate">{data?.table.label || "Table"}</span>
          </header>
          <div className="px-5 pb-28">{children}</div>
          <div className="fixed bottom-0 left-1/2 z-30 w-full max-w-[440px] -translate-x-1/2 border-t border-mist bg-white p-3">
            <div className="grid grid-cols-2 gap-2">
              <CallButton token={token} />
              <Link href={`/t/${token}/cart`} className="btn btn-primary">Order{count ? ` · ${count}` : ""}</Link>
            </div>
          </div>
        </div>
      </div>
    </GuestCtx.Provider>
  );
}

function CallButton({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  async function send(reason: string) {
    try {
      const res = await api<{ message: string }>(`/api/t/${token}/calls`, { method: "POST", body: JSON.stringify({ reason }) });
      setMsg(res.message);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "That didn't go through. Please try again, or tap to call a waiter.");
    }
  }
  return (
    <>
      <button className="btn btn-ghost" onClick={() => { setOpen(true); setMsg(""); }}>Call waiter</button>
      {open && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-midnight/40 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-[440px] rounded-xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
            {msg ? <p className="text-lg">{msg}</p> : (
              <>
                <h2 className="font-heading text-2xl font-extrabold">What do you need?</h2>
                <div className="mt-4 grid gap-2">
                  {[["water", "Water"], ["bill", "Bill"], ["help", "Help"]].map(([id, label]) => (
                    <button key={id} className="btn btn-ghost" onClick={() => send(id)}>{label}</button>
                  ))}
                </div>
              </>
            )}
            <button className="btn btn-primary mt-4 w-full" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </>
  );
}

export function Welcome() {
  const { data, token, reload } = useGuest();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const guest = data.guest;
  async function recognise(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api<{ known: boolean; token?: string; guest?: { name: string } }>(`/api/t/${token}/recognise`, { method: "POST", body: JSON.stringify({ phone }) });
      if (res.known && res.token) {
        saveGuest(token, res.token, res.guest?.name || "");
        await reload();
      }
    } finally { setBusy(false); }
  }
  if (guest?.name) {
    return (
      <div className="pt-2">
        <p className="text-sm text-slate">{data.restaurant.name}</p>
        <h1 className="font-heading text-4xl font-extrabold leading-tight tracking-tight">Welcome back, {guest.name}.</h1>
        <p className="mt-1 text-lg">The usual?</p>
        {guest.streakUnlocked && <p className="mt-2 inline-block rounded-md bg-lime px-2 py-1 text-sm text-midnight">A bigger thank-you is saved for you.</p>}
      </div>
    );
  }
  return (
    <div className="pt-2">
      <p className="text-sm text-slate">{data.restaurant.name}</p>
      <h1 className="font-heading text-4xl font-extrabold leading-tight tracking-tight">Welcome to {data.restaurant.name}.</h1>
      <p className="mt-1">Here&apos;s the menu.</p>
      <form onSubmit={recognise} className="mt-4 flex gap-2">
        <input aria-label="Phone number" placeholder="Been here before? Your number" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button className="btn btn-ghost shrink-0" disabled={busy}>Find me</button>
      </form>
    </div>
  );
}

export function UsualCard() {
  const { data, token, reload, guestToken } = useGuest();
  const usual = data?.guest?.usual || [];
  if (!usual.length) return null;
  const total = usual.reduce((n, l) => n + l.lineTotal, 0);
  async function add() {
    await api(`/api/t/${token}/cart/usual`, { method: "POST", token: guestToken, body: "{}" });
    await reload();
  }
  return (
    <section className="card mt-5 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label text-slate">The usual</p>
          <ul className="mt-2 space-y-1">
            {usual.map((l) => <li key={l.id}>{l.qty > 1 ? `${l.qty} × ` : ""}{l.name}</li>)}
          </ul>
          <p className="money mt-2 text-sm">{money(total, data?.restaurant.currency)}</p>
        </div>
        <button className="btn btn-primary !px-4" onClick={add}>Add</button>
      </div>
    </section>
  );
}

export { money };
