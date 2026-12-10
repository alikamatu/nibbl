"use client";

import Link from "next/link";
import { useState } from "react";
import { GuestFooter } from "@/components/guest/GuestFooter";
import { ActiveOrdersBanner, UsualCard, Welcome, useGuest } from "@/components/guest/GuestFrame";
import { Alert, ChipGroup, Skeleton } from "@/components/ui";
import { IconImage, IconPlus } from "@/components/ui/icons";
import { money } from "@/lib/format";

export default function MenuPage() {
  const { data, error, token } = useGuest();
  const [cat, setCat] = useState("");
  if (error && !data)
    return (
      <div className="pt-6">
        <Alert tone="error" title="The menu didn't open">
          {error}
        </Alert>
      </div>
    );
  if (!data)
    return (
      <div className="grid gap-3 pt-2" role="status" aria-label="Opening the menu">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-20 w-4/5" />
        <Skeleton className="mt-4 h-10 w-full rounded-full" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[116px] rounded-[24px]" />
        ))}
      </div>
    );
  const active = cat || data.categories[0]?.id;
  const items = data.items.filter((i) => i.categoryId === active);
  return (
    <div>
      <Welcome />
      <ActiveOrdersBanner />
      <UsualCard />
      {data.categories.length > 1 ? (
        <div className="guest-cats">
          <ChipGroup
            label="Menu section"
            value={active}
            onChange={(v) => {
              setCat(v);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            options={data.categories.map((c) => ({ value: c.id, label: c.name }))}
          />
        </div>
      ) : null}
      <ul key={active} className="u-stagger mt-3 grid gap-3">
        {items.map((item) => {
          const inner = (
            <>
              <div className="guest-thumb">
                {item.photoUrl ? (
                  <img
                    src={item.photoUrl}
                    alt=""
                    width={92}
                    height={92}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <IconImage size={24} />
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col py-1">
                <h2 className="font-heading text-[17px] font-bold leading-[22px] tracking-tight">
                  {item.name}
                </h2>
                <p className="mt-1 line-clamp-2 text-[14px] leading-5 text-slate">
                  {item.soldOut ? "Sold out for today." : item.description}
                </p>
                <div className="mt-auto flex items-end justify-between gap-2 pt-2">
                  <span className="money text-[15px] font-semibold">
                    {money(item.price, data.restaurant.currency)}
                  </span>
                  {!item.soldOut ? (
                    <span className="guest-add" aria-hidden="true">
                      <IconPlus size={18} strokeWidth={2.4} />
                    </span>
                  ) : null}
                </div>
              </div>
            </>
          );
          return (
            <li key={item.id}>
              {item.soldOut ? (
                <div className="guest-item" aria-disabled="true">
                  {inner}
                </div>
              ) : (
                <Link
                  href={`/t/${token}/item/${item.id}`}
                  className="guest-item"
                  aria-label={`${item.name}, ${money(item.price, data.restaurant.currency)}`}
                >
                  {inner}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      <GuestFooter />
    </div>
  );
}
