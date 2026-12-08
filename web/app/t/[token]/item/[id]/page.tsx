"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { useGuest } from "@/components/guest/GuestFrame";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

export default function ItemPage() {
  const { token, id } = useParams<{ token: string; id: string }>();
  const { data, reload } = useGuest();
  const router = useRouter();
  const item = data?.items.find((i) => i.id === id);
  const [qty, setQty] = useState(1);
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [err, setErr] = useState("");
  if (!data) return <p className="pt-6 text-slate">Opening the menu…</p>;
  if (!item) return <p className="pt-6">That item isn&apos;t on the menu.</p>;
  function toggle(group: string, option: string, max: number) {
    setPicks((prev) => {
      const cur = prev[group] || [];
      if (max <= 1) return { ...prev, [group]: [option] };
      const next = cur.includes(option) ? cur.filter((x) => x !== option) : [...cur, option].slice(0, max);
      return { ...prev, [group]: next };
    });
  }
  async function add() {
    const modifiers = Object.entries(picks).flatMap(([groupId, ids]) => ids.map((optionId) => ({ groupId, optionId })));
    try {
      await api(`/api/t/${token}/cart/lines`, { method: "POST", body: JSON.stringify({ itemId: item!.id, qty, modifiers }) });
      await reload();
      router.push(`/t/${token}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    }
  }
  return (
    <div>
      <Link href={`/t/${token}`} className="text-sm text-scan">Menu</Link>
      <div className="mt-3 overflow-hidden rounded-xl bg-mist">
        {item.photoUrl && <img src={item.photoUrl} alt="" className="aspect-[4/3] w-full object-cover" />}
      </div>
      <h1 className="mt-4 font-heading text-3xl font-extrabold">{item.name}</h1>
      <p className="text-slate">{item.description}</p>
      <p className="money mt-2">{money(item.price, data.restaurant.currency)}</p>
      {item.soldOut && <p className="mt-4">Sold out for today.</p>}
      {!item.soldOut && (
        <>
          {item.modifiers.map((g) => (
            <fieldset key={g.id} className="mt-5">
              <legend className="label text-slate">{g.name}{g.required ? "" : " · optional"}</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {g.options.map((o) => {
                  const on = (picks[g.id] || []).includes(o.id);
                  return (
                    <button type="button" key={o.id} onClick={() => toggle(g.id, o.id, g.max || 1)} className={`rounded-full px-3 py-2 text-sm ${on ? "bg-scan text-white" : "border border-mist"}`}>
                      {o.name}{o.price ? ` · ${money(o.price, data.restaurant.currency)}` : ""}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <div className="mt-6 flex items-center gap-3">
            <button className="btn btn-ghost !px-4" onClick={() => setQty(Math.max(1, qty - 1))}>−</button>
            <span className="font-mono">{qty}</span>
            <button className="btn btn-ghost !px-4" onClick={() => setQty(qty + 1)}>+</button>
          </div>
          {err && <p className="mt-3 text-alert">{err}</p>}
          <button className="btn btn-primary mt-4 w-full" onClick={add}>Add to order</button>
        </>
      )}
    </div>
  );
}
