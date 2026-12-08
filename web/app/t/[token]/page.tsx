"use client";

import Link from "next/link";
import { useState } from "react";
import { UsualCard, Welcome, useGuest } from "@/components/guest/GuestFrame";
import { money } from "@/lib/format";

export default function MenuPage() {
  const { data, error, token } = useGuest();
  const [cat, setCat] = useState("");
  if (error && !data) return <p className="pt-8">{error}</p>;
  if (!data) return <p className="pt-8 text-slate">Opening the menu…</p>;
  const active = cat || data.categories[0]?.id;
  const items = data.items.filter((i) => i.categoryId === active);
  return (
    <div>
      <Welcome />
      <UsualCard />
      <div className="mt-5 flex gap-2 overflow-x-auto pb-1">
        {data.categories.map((c) => (
          <button key={c.id} onClick={() => setCat(c.id)} className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${c.id === active ? "bg-scan text-white" : "border border-mist bg-white"}`}>{c.name}</button>
        ))}
      </div>
      <ul className="mt-3 divide-y divide-mist">
        {items.map((item) => (
          <li key={item.id} className={item.soldOut ? "opacity-60" : ""}>
            <Link href={item.soldOut ? "#" : `/t/${token}/item/${item.id}`} className="flex gap-3 py-4">
              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-mist">
                {item.photoUrl && <img src={item.photoUrl} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-heading text-lg font-bold leading-6">{item.name}</h2>
                  {!item.soldOut && <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-scan text-lg text-white">+</span>}
                </div>
                <p className="text-sm text-slate">{item.soldOut ? "Sold out for today." : item.description}</p>
                <p className="money mt-1 text-sm">{money(item.price, data.restaurant.currency)}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
