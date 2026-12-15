"use client";

import Link from "next/link";
import { useState } from "react";
import { GuestFooter } from "@/components/guest/GuestFooter";
import { ActiveOrdersBanner, UsualCard, Welcome, useGuest } from "@/components/guest/GuestFrame";
import { Alert, Badge, ChipGroup, Skeleton } from "@/components/ui";
import { IconClock, IconImage, IconPlus } from "@/components/ui/icons";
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
  const active =
    cat && data.categories.some((c) => c.id === cat) ? cat : data.categories[0]?.id || "";
  const items = data.items.filter((i) => i.categoryId === active);
  return (
    <div>
      <Welcome />
      {data.branch?.paused ? (
        <Alert tone="warning" className="mt-3" title={`${data.branch.name} is temporarily paused`}>
          Table ordering is paused right now. You can browse the menu or call a waiter for help.
        </Alert>
      ) : null}
      <ActiveOrdersBanner />
      <UsualCard />
      {data.servingLabel ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-midnight px-3 py-1 text-[12px] font-semibold text-white shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-lime" aria-hidden="true" />
            <span>{data.servingLabel}</span>
          </span>
          {data.nextSchedule ? (
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-slate">
              <IconClock size={13} />
              Next: {data.nextSchedule.name} at {data.nextSchedule.startsAt}
            </span>
          ) : null}
        </div>
      ) : null}
      {data.categories.length === 0 ? (
        <div className="mt-5 rounded-[24px] bg-white p-6 text-center shadow-[var(--ui-shadow-1)]">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-midnight/5 text-midnight">
            <IconClock size={22} />
          </div>
          <h2 className="mt-3 font-heading text-[20px] font-bold tracking-tight text-midnight">
            {data.nextSchedule
              ? `${data.nextSchedule.name} starts at ${data.nextSchedule.startsAt}`
              : "Kitchen is between menus"}
          </h2>
          <p className="mt-1.5 text-[14px] leading-6 text-slate">
            {data.nextSchedule
              ? "Check back shortly — the menu switches automatically as soon as service begins."
              : "Everything currently on this shift is sold out or not being served right now."}
          </p>
        </div>
      ) : null}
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
      {items.length > 0 ? (
        <ul key={active} className="u-stagger mt-3 grid gap-3">
          {items.map((item) => {
            const rem = item.stockRemaining ?? 0;
            const lowAt = item.lowStockAt || 3;
            const showLow = Boolean(!item.soldOut && item.trackStock && rem > 0 && rem <= lowAt);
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
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="money text-[15px] font-semibold">
                        {money(item.price, data.restaurant.currency)}
                      </span>
                      {showLow ? <Badge tone="amber">Only {rem} left</Badge> : null}
                    </div>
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
      ) : null}
      <GuestFooter />
    </div>
  );
}
