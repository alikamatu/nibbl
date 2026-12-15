"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  Input,
  Segmented,
  Sheet,
  SkeletonRows,
  useToast,
} from "@/components/ui";
import { IconMinus, IconPlus, IconSearch } from "@/components/ui/icons";

export type KitchenStockItem = {
  id: string;
  name: string;
  soldOut: boolean;
  active: boolean;
  trackStock?: boolean;
  dailyStock?: number;
  stockRemaining?: number;
  lowStockAt?: number;
};

export function KitchenStockSheet({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged?: (items: KitchenStockItem[]) => void;
}) {
  const toast = useToast();
  const [items, setItems] = useState<KitchenStockItem[] | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "alerts">("all");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const list = await staffApi<KitchenStockItem[]>("/api/items");
      const active = (list || []).filter((i) => i.active !== false);
      setItems(active);
      setErr("");
      onChanged?.(active);
    } catch (e) {
      setErr(errText(e));
      setItems([]);
    }
  }, [onChanged]);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, load]);

  const alertCount = useMemo(() => {
    return (items || []).filter(
      (i) => i.soldOut || (i.trackStock && (i.stockRemaining ?? 0) <= (i.lowStockAt || 3))
    ).length;
  }, [items]);

  const trackedCount = useMemo(() => (items || []).filter((i) => i.trackStock).length, [items]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items || [])
      .filter((i) => {
        if (filter === "alerts") {
          const isAlert =
            i.soldOut || (i.trackStock && (i.stockRemaining ?? 0) <= (i.lowStockAt || 3));
          if (!isAlert) return false;
        }
        if (q && !i.name.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.soldOut !== b.soldOut) return a.soldOut ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [items, search, filter]);

  async function toggleSoldOut(item: KitchenStockItem) {
    setBusy(item.id);
    try {
      const updated = await staffApi<KitchenStockItem>(`/api/items/${item.id}/availability`, {
        method: "PUT",
        body: JSON.stringify({ soldOut: !item.soldOut }),
      });
      setItems((prev) => {
        const next = (prev || []).map((x) => (x.id === updated.id ? updated : x));
        onChanged?.(next);
        return next;
      });
      toast.success(
        updated.soldOut ? `${updated.name} 86'd (sold out).` : `${updated.name} is back on.`
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function bumpStock(item: KitchenStockItem, delta: number) {
    setBusy(`${item.id}:stock`);
    try {
      const updated = await staffApi<KitchenStockItem>(`/api/items/${item.id}/stock`, {
        method: "PUT",
        body: JSON.stringify({ delta }),
      });
      setItems((prev) => {
        const next = (prev || []).map((x) => (x.id === updated.id ? updated : x));
        onChanged?.(next);
        return next;
      });
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function resetAll() {
    setBusy("reset");
    try {
      const res = await staffApi<{ ok: boolean; resetCount: number }>("/api/menu/stock/reset", {
        method: "POST",
        body: "{}",
      });
      await load();
      toast.success(
        res.resetCount > 0
          ? `Reset daily stock for ${res.resetCount} ${res.resetCount === 1 ? "dish" : "dishes"}.`
          : "No dishes are tracking daily stock."
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="86 & daily stock"
      description="Mark dishes sold out or adjust remaining counts. Guest menus update immediately."
    >
      <div className="grid gap-4 pb-2">
        {err ? <Alert tone="error">{err}</Alert> : null}

        <div className="flex flex-wrap items-center gap-2">
          <Input
            start={<IconSearch size={16} />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search dish…"
            wrapClassName="flex-1 min-w-[160px]"
          />
          <Segmented
            label="Filter stock"
            size="sm"
            value={filter}
            onChange={(v) => setFilter(v as "all" | "alerts")}
            options={[
              { value: "all", label: `All (${(items || []).length})` },
              { value: "alerts", label: `Low / 86 (${alertCount})` },
            ]}
          />
        </div>

        {items === null ? (
          <SkeletonRows rows={5} height={64} />
        ) : visible.length === 0 ? (
          <div className="rounded-[20px] bg-[rgba(11,31,51,0.04)] p-8 text-center text-sm text-slate">
            {filter === "alerts"
              ? "Every dish is well stocked right now."
              : "No dishes match your search."}
          </div>
        ) : (
          <ul className="grid gap-2">
            {visible.map((item) => {
              const rem = item.stockRemaining ?? 0;
              const daily = item.dailyStock ?? 0;
              const lowAt = item.lowStockAt || 3;
              const isLow = Boolean(item.trackStock && rem > 0 && rem <= lowAt);
              return (
                <li
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-[18px] p-3.5 transition ${
                    item.soldOut
                      ? "bg-[#e5483b]/8 ring-1 ring-[#e5483b]/20"
                      : "bg-[rgba(11,31,51,0.035)]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-heading text-[15px] font-bold text-midnight">
                      {item.name}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {item.trackStock ? (
                        <Badge tone={rem <= 0 ? "red" : isLow ? "amber" : "green"}>
                          {rem <= 0 ? `0 / ${daily} · 86'd` : `${rem} / ${daily} left`}
                        </Badge>
                      ) : item.soldOut ? (
                        <Badge tone="red">86&apos;d · Sold out</Badge>
                      ) : (
                        <Badge tone="green">Available</Badge>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.trackStock ? (
                      <div className="flex items-center gap-1 rounded-full bg-white p-1 shadow-sm">
                        <button
                          type="button"
                          aria-label={`Decrease ${item.name} stock`}
                          disabled={busy === `${item.id}:stock` || rem <= 0}
                          onClick={() => bumpStock(item, -1)}
                          className="grid h-8 w-8 place-items-center rounded-full bg-mist text-midnight transition hover:bg-[rgba(11,31,51,0.1)] disabled:opacity-40"
                        >
                          <IconMinus size={14} />
                        </button>
                        <span className="min-w-[30px] text-center font-mono text-[14px] font-bold text-midnight">
                          {rem}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${item.name} stock`}
                          disabled={busy === `${item.id}:stock`}
                          onClick={() => bumpStock(item, 1)}
                          className="grid h-8 w-8 place-items-center rounded-full bg-mist text-midnight transition hover:bg-[rgba(11,31,51,0.1)] disabled:opacity-40"
                        >
                          <IconPlus size={14} />
                        </button>
                      </div>
                    ) : null}

                    <Button
                      type="button"
                      size="sm"
                      variant={item.soldOut ? "primary" : "danger"}
                      loading={busy === item.id}
                      onClick={() => toggleSoldOut(item)}
                    >
                      {item.soldOut ? "Back on" : "86 it"}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {trackedCount > 0 ? (
          <div className="border-t border-[rgba(11,31,51,0.08)] pt-3">
            <Button
              type="button"
              variant="soft"
              block
              loading={busy === "reset"}
              onClick={resetAll}
            >
              Reset all {trackedCount} tracked dishes to daily par
            </Button>
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}
