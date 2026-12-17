"use client";

import { useEffect, useState } from "react";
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

  useEffect(() => {
    setQty(1);
    setPicks({});
    setMissing([]);
  }, [item]);

  if (!item || !data) return <Sheet open={false} onClose={onClose} title="" />;
  const cur = data.restaurant.currency;
  const maxQty = item.trackStock ? Math.max(1, Math.min(20, item.stockRemaining ?? 1)) : 20;
  const chosen = item.modifiers.flatMap((g) =>
    (picks[g.id] || []).flatMap((id) => {
      const o = g.options.find((x) => x.id === id);
      return o ? [{ groupId: g.id, optionId: o.id, name: o.name, price: o.price }] : [];
    })
  );
  const unit = item.price + chosen.reduce((n, m) => n + m.price, 0);

  function addIt() {
    const need = item!.modifiers.filter((g) => g.required && !(picks[g.id] || []).length);
    setMissing(need.map((g) => g.id));
    if (need.length) return;
    add({
      itemId: item!.id,
      name: item!.name,
      photoUrl: item!.photoUrl,
      qty,
      unitPrice: unit,
      modifiers: chosen,
    });
    toast.success(`${qty > 1 ? `${qty} × ` : ""}${item!.name} added.`);
    onClose();
  }

  const opts = (g: Item["modifiers"][number]) =>
    g.options.map((o) => ({
      value: o.id,
      disabled: Boolean(o.soldOut),
      label: (
        <span className="flex items-center gap-2">
          <span className="min-w-0 truncate">{o.name}</span>
          {o.soldOut ? <Badge tone="red">Sold out</Badge> : null}
        </span>
      ),
      aside: o.soldOut || !o.price ? undefined : `+${money(o.price, cur)}`,
    }));

  return (
    <Sheet
      open={!!item}
      onClose={onClose}
      variant="sheet"
      title={item.name}
      description={item.description || undefined}
    >
      <div className="grid gap-6">
        {item.photoUrl ? (
          <img
            src={item.photoUrl}
            alt=""
            className="aspect-[4/3] w-full rounded-[20px] object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : null}
        {item.modifiers.map((g) => {
          const legend = (
            <span className="flex items-center gap-2">
              {g.name}
              {g.required ? (
                <Badge tone={missing.includes(g.id) ? "red" : "neutral"}>Required</Badge>
              ) : (
                <span className="u-label-opt !ml-0">Optional</span>
              )}
            </span>
          );
          return (
            <div key={g.id}>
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
        <div className="flex items-center gap-3">
          <Stepper
            value={qty}
            min={1}
            max={maxQty}
            onChange={setQty}
            label={`Quantity of ${item.name}`}
          />
          <Button className="min-w-0 flex-1" size="lg" onClick={addIt}>
            Add · {money(unit * qty, cur)}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
