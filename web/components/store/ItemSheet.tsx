"use client";

import { useEffect, useRef, useState } from "react";
import type { Item } from "@/components/guest/GuestFrame";
import {
  Alert,
  Badge,
  Button,
  CheckboxGroup,
  RadioGroup,
  Sheet,
  Stepper,
  useToast,
} from "@/components/ui";
import { money } from "@/lib/format";
import { useStore } from "./StoreFrame";

/** Choose options and quantity for a dish, then add it to the basket. */
export function ItemSheet({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const { data, add } = useStore();
  const toast = useToast();
  const [qty, setQty] = useState(1);
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const lastItemRef = useRef<Item | null>(null);
  if (item) lastItemRef.current = item;

  useEffect(() => {
    setQty(1);
    setPicks({});
    setMissing([]);
  }, [item]);

  const activeItem = item ?? lastItemRef.current;
  if (!activeItem || !data) return <Sheet open={false} onClose={onClose} title="" />;

  const cur = data.restaurant.currency;
  const maxQty = activeItem.trackStock
    ? Math.max(1, Math.min(20, activeItem.stockRemaining ?? 1))
    : 20;
  const safeQty = Math.min(qty, maxQty);
  const lowStock = Boolean(
    !activeItem.soldOut &&
    activeItem.trackStock &&
    (activeItem.stockRemaining ?? 0) > 0 &&
    (activeItem.stockRemaining ?? 0) <= (activeItem.lowStockAt || 3)
  );
  const chosen = activeItem.modifiers.flatMap((g) =>
    (picks[g.id] || []).flatMap((id) => {
      const o = g.options.find((x) => x.id === id);
      return o ? [{ groupId: g.id, optionId: o.id, name: o.name, price: o.price }] : [];
    })
  );
  const unit = activeItem.price + chosen.reduce((n, m) => n + m.price, 0);

  function addIt() {
    if (!item) return;
    const need = item.modifiers.filter((g) => g.required && !(picks[g.id] || []).length);
    setMissing(need.map((g) => g.id));
    if (need.length) {
      document
        .getElementById(`store-mod-${need[0].id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    add({
      itemId: item.id,
      name: item.name,
      photoUrl: item.photoUrl,
      qty: safeQty,
      unitPrice: unit,
      modifiers: chosen,
    });
    toast.success(`${safeQty > 1 ? `${safeQty} × ` : ""}${item.name} added.`);
    onClose();
  }

  const opts = (g: Item["modifiers"][number]) =>
    g.options.map((o) => ({
      value: o.id,
      disabled: Boolean(o.soldOut),
      label: (
        <span className="flex min-w-0 items-center gap-2">
          {o.photoUrl ? (
            <img
              src={o.photoUrl}
              alt=""
              width={32}
              height={32}
              loading="lazy"
              decoding="async"
              className="h-8 w-8 shrink-0 rounded-[8px] object-cover"
            />
          ) : null}
          <span className="min-w-0 truncate">{o.name}</span>
          {o.soldOut ? <Badge tone="red">Sold out</Badge> : null}
        </span>
      ),
      aside: o.soldOut || !o.price ? undefined : `+${money(o.price, cur)}`,
    }));

  return (
    <Sheet
      open={Boolean(item && data)}
      onClose={onClose}
      variant="dialog"
      title={activeItem.name}
      className="sm:!max-h-[min(84svh,660px)] sm:!w-[min(460px,calc(100vw-32px))]"
      footer={
        <div className="flex w-full items-center gap-2.5 border-t border-[rgba(11,31,51,0.08)] pt-3 sm:gap-3">
          <Stepper
            size="sm"
            value={safeQty}
            min={1}
            max={maxQty}
            onChange={setQty}
            label={`Quantity of ${activeItem.name}`}
          />
          <Button className="min-w-0 flex-1 !px-4 sm:!px-6" onClick={addIt}>
            Add · {money(unit * safeQty, cur)}
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 sm:gap-5">
        {activeItem.photoUrl ? (
          <img
            src={activeItem.photoUrl}
            alt=""
            className="h-40 w-full rounded-[16px] object-cover sm:h-48"
            loading="lazy"
            decoding="async"
          />
        ) : null}
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="money text-[16px] font-semibold text-midnight">
              {money(activeItem.price, cur)}
            </span>
            {lowStock ? (
              <Badge tone="amber">Only {activeItem.stockRemaining} left today</Badge>
            ) : null}
          </div>
          {activeItem.description ? (
            <p className="text-[14px] leading-5 text-slate">{activeItem.description}</p>
          ) : null}
        </div>
        {activeItem.modifiers.map((g) => {
          const legend = (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{g.name}</span>
              {g.required ? (
                <Badge tone={missing.includes(g.id) ? "red" : "neutral"}>Required</Badge>
              ) : (
                <span className="u-label-opt !ml-0">Optional</span>
              )}
              {g.max > 1 ? <span className="u-label-opt !ml-0">· up to {g.max}</span> : null}
            </span>
          );
          return (
            <div key={g.id} id={`store-mod-${g.id}`} className="scroll-mt-4">
              {g.max > 1 ? (
                <CheckboxGroup
                  legend={legend}
                  value={picks[g.id] || []}
                  max={g.max}
                  onChange={(v) => {
                    setPicks((p) => ({ ...p, [g.id]: v }));
                    setMissing((m) => m.filter((x) => x !== g.id));
                  }}
                  options={opts(g)}
                />
              ) : (
                <RadioGroup
                  legend={legend}
                  value={(picks[g.id] || [])[0] || ""}
                  onChange={(v) => {
                    setPicks((p) => ({ ...p, [g.id]: [v] }));
                    setMissing((m) => m.filter((x) => x !== g.id));
                  }}
                  options={opts(g)}
                />
              )}
              {missing.includes(g.id) ? (
                <p className="u-error mt-2">Choose one to continue.</p>
              ) : null}
            </div>
          );
        })}
        {missing.length ? <Alert tone="error">Choose the required options above.</Alert> : null}
      </div>
    </Sheet>
  );
}
