"use client";

import { useState } from "react";
import type { Item } from "@/components/guest/GuestFrame";
import { ItemSheet } from "@/components/store/ItemSheet";
import { useStore } from "@/components/store/StoreFrame";
import { Alert, Badge, ChipGroup, EmptyState, Segmented, Skeleton } from "@/components/ui";
import { IconBag, IconBike, IconImage, IconPlus } from "@/components/ui/icons";
import { money } from "@/lib/format";

export default function StoreMenu() {
  const { data, error, mode, setMode } = useStore();
  const [cat, setCat] = useState("");
  const [open, setOpen] = useState<Item | null>(null);

  if (error && !data) {
    return (
      <div className="pt-6">
        <EmptyState icon={<IconBag size={26} />} title="Online ordering isn't open">
          {error}
        </EmptyState>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="grid gap-3 pt-2" role="status" aria-label="Opening the menu">
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-12 w-full rounded-full" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[116px] rounded-[24px]" />
        ))}
      </div>
    );
  }

  const cur = data.restaurant.currency;
  const active =
    cat && data.categories.some((c) => c.id === cat) ? cat : data.categories[0]?.id || "";
  const items = data.items.filter((i) => i.categoryId === active);
  const anyOpen = data.branches.some((b) => b.accepting);
  const anyLater = data.branches.some((b) => (b.slots || []).length > 0);

  return (
    <div>
      {data.restaurant.coverUrl ? (
        <div className="guest-cover -mx-5 mb-4">
          <img src={data.restaurant.coverUrl} alt="" />
        </div>
      ) : null}
      <h1 className="guest-title">{data.restaurant.name}</h1>
      {data.restaurant.description ? (
        <p className="mt-1 text-[15px] leading-6 text-slate">{data.restaurant.description}</p>
      ) : null}

      {data.pickup && data.delivery ? (
        <Segmented
          label="How you'll get your order"
          value={mode}
          onChange={setMode}
          className="mt-4 w-full"
          options={[
            {
              value: "delivery",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <IconBike size={16} /> Delivery
                </span>
              ),
            },
            {
              value: "pickup",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <IconBag size={16} /> Pickup
                </span>
              ),
            },
          ]}
        />
      ) : (
        <p className="mt-3">
          <Badge tone="blue">{data.delivery ? "Delivery only" : "Pickup only"}</Badge>
        </p>
      )}

      {data.paused ? (
        <Alert tone="warning" className="mt-3" title="Orders are paused for a little while">
          The kitchen is catching up. You can browse the menu and try again shortly.
        </Alert>
      ) : !anyOpen ? (
        <Alert tone="info" className="mt-3" title="Closed right now">
          {anyLater
            ? "You can still order for a time later today."
            : data.branches[0]?.reason || "Have a look at the menu and come back when we're open."}
        </Alert>
      ) : null}

      {data.categories.length > 1 ? (
        <div className="guest-cats">
          <ChipGroup
            label="Menu section"
            value={active}
            onChange={(v) => setCat(v)}
            options={data.categories.map((c) => ({ value: c.id, label: c.name }))}
          />
        </div>
      ) : null}

      {data.categories.length === 0 ? (
        <EmptyState className="mt-6" title="Nothing on the menu right now">
          Come back when the kitchen is serving.
        </EmptyState>
      ) : (
        <ul key={active} className="u-stagger mt-3 grid gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="guest-item w-full text-left"
                disabled={item.soldOut}
                aria-disabled={item.soldOut || undefined}
                onClick={() => setOpen(item)}
                aria-label={`${item.name}, ${money(item.price, cur)}`}
              >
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
                      {money(item.price, cur)}
                    </span>
                    {!item.soldOut ? (
                      <span className="guest-add" aria-hidden="true">
                        <IconPlus size={18} strokeWidth={2.4} />
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-8 pb-4 text-center text-[13px] text-slate">Ordering by Nibbl</p>
      <ItemSheet item={open} onClose={() => setOpen(null)} />
    </div>
  );
}
