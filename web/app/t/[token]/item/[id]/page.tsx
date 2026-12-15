"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { DishGallery, type GallerySlide } from "@/components/guest/DishGallery";
import { useGuest } from "@/components/guest/GuestFrame";
import {
  Alert,
  Badge,
  Button,
  CheckboxGroup,
  EmptyState,
  RadioGroup,
  Skeleton,
  Stepper,
  useToast,
} from "@/components/ui";
import { IconArrowLeft } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

export default function ItemPage() {
  const { token, id } = useParams<{ token: string; id: string }>();
  const { data, reload } = useGuest();
  const router = useRouter();
  const toast = useToast();
  const item = data?.items.find((i) => i.id === id);
  const [qty, setQty] = useState(1);
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [activeSlide, setActiveSlide] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Build gallery slides: base dish photos + any modifier/flavor photos.
  const slides = useMemo<GallerySlide[]>(() => {
    if (!item) return [];
    const base: GallerySlide[] = item.photos?.length
      ? item.photos.map((p) => ({ id: p.id, url: p.url }))
      : item.photoUrl
        ? [{ id: "primary", url: item.photoUrl }]
        : [];
    const seen = new Set(base.map((s) => s.url));
    for (const g of item.modifiers) {
      for (const o of g.options) {
        if (o.photoUrl && !seen.has(o.photoUrl)) {
          seen.add(o.photoUrl);
          base.push({ id: `opt-${g.id}-${o.id}`, url: o.photoUrl, caption: o.name });
        }
      }
    }
    return base;
  }, [item]);

  // Preload all dish and flavor images on mount so switching flavors is instant.
  useEffect(() => {
    if (!slides.length) return;
    for (const s of slides) {
      const img = new window.Image();
      img.decoding = "async";
      img.src = s.url;
    }
  }, [slides]);

  function selectOptionImage(groupId: string, optionIds: string[]) {
    if (!item) return;
    const grp = item.modifiers.find((g) => g.id === groupId);
    if (!grp) return;
    // Prefer the most recently picked option that has its own photo.
    for (let i = optionIds.length - 1; i >= 0; i--) {
      const opt = grp.options.find((o) => o.id === optionIds[i]);
      if (opt?.photoUrl) {
        const idx = slides.findIndex((s) => s.url === opt.photoUrl);
        if (idx >= 0) {
          setActiveSlide(idx);
          return;
        }
      }
    }
    // If the newly picked flavor has no dedicated photo, fall back to the dish cover photo.
    if (optionIds.length > 0 && slides.length > 0) {
      setActiveSlide(0);
    }
  }

  const back = (
    <Link href={`/t/${token}`} className="u-btn u-btn-ghost u-btn-sm -ml-3 mb-3">
      <IconArrowLeft size={18} />
      <span>Menu</span>
    </Link>
  );
  if (!data)
    return (
      <div className="grid gap-4">
        <Skeleton className="-mx-5 aspect-[4/3] rounded-none" />
        <Skeleton className="h-9 w-3/4" />
        <Skeleton className="h-5 w-1/2" />
      </div>
    );
  if (!item)
    return (
      <>
        {back}
        <EmptyState title="That dish isn't on the menu">
          It may have been taken off today. Have a look at what else there is.
        </EmptyState>
      </>
    );

  const cur = data.restaurant.currency;
  const maxQty = item.trackStock ? Math.max(1, Math.min(20, item.stockRemaining ?? 1)) : 20;
  const lowStock = Boolean(
    !item.soldOut &&
    item.trackStock &&
    (item.stockRemaining ?? 0) > 0 &&
    (item.stockRemaining ?? 0) <= (item.lowStockAt || 3)
  );
  const extras = item.modifiers.reduce(
    (sum, g) =>
      sum +
      (picks[g.id] || []).reduce((s, o) => s + (g.options.find((x) => x.id === o)?.price || 0), 0),
    0
  );
  const lineTotal = (item.price + extras) * qty;

  async function add() {
    const need = item!.modifiers.filter((g) => g.required && !(picks[g.id] || []).length);
    setMissing(need.map((g) => g.id));
    if (need.length) {
      document
        .getElementById(`mod-${need[0].id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const modifiers = Object.entries(picks).flatMap(([groupId, ids]) =>
      ids.map((optionId) => ({ groupId, optionId }))
    );
    setBusy(true);
    setErr("");
    try {
      await api(`/api/t/${token}/cart/lines`, {
        method: "POST",
        body: JSON.stringify({ itemId: item!.id, qty, modifiers }),
      });
      await reload();
      toast.success(`${qty > 1 ? `${qty} × ` : ""}${item!.name} added.`);
      router.push(`/t/${token}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
      setBusy(false);
    }
  }

  const opt = (g: (typeof item.modifiers)[number]) =>
    g.options.map((o) => ({
      value: o.id,
      disabled: Boolean(o.soldOut),
      label: (
        <span className="flex items-center gap-2.5">
          {o.photoUrl ? (
            <img
              src={o.photoUrl}
              alt=""
              width={36}
              height={36}
              loading="lazy"
              decoding="async"
              className="h-9 w-9 shrink-0 rounded-[10px] object-cover"
            />
          ) : null}
          <span className="min-w-0 truncate">{o.name}</span>
          {o.soldOut ? <Badge tone="red">Sold out</Badge> : null}
        </span>
      ),
      aside: o.soldOut ? undefined : o.price ? `+${money(o.price, cur)}` : undefined,
    }));

  return (
    <div>
      <DishGallery
        slides={slides}
        activeIndex={activeSlide}
        onSelect={setActiveSlide}
        backHref={`/t/${token}`}
        itemName={item.name}
      />

      <div className="mt-5 flex items-start justify-between gap-4">
        <h1 className="guest-title !text-[32px]">{item.name}</h1>
        <span className="money shrink-0 pt-1.5 text-[17px] font-semibold">
          {money(item.price, cur)}
        </span>
      </div>
      {item.description ? (
        <p className="mt-2 text-[16px] leading-[25px] text-slate">{item.description}</p>
      ) : null}
      {lowStock ? (
        <div className="mt-2.5">
          <Badge tone="amber">Only {item.stockRemaining} left today</Badge>
        </div>
      ) : null}

      {item.soldOut ? (
        <Alert tone="warning" className="mt-6">
          Sold out for today.
        </Alert>
      ) : (
        <>
          <div className="mt-6 grid gap-6">
            {item.modifiers.map((g) => {
              const legend = (
                <span className="flex items-center gap-2">
                  {g.name}
                  {g.required ? (
                    <Badge tone={missing.includes(g.id) ? "red" : "neutral"}>Required</Badge>
                  ) : (
                    <span className="u-label-opt !ml-0">Optional</span>
                  )}
                  {g.max > 1 ? <span className="u-label-opt !ml-0">· up to {g.max}</span> : null}
                </span>
              );
              return (
                <div key={g.id} id={`mod-${g.id}`} className="scroll-mt-24">
                  {g.max > 1 ? (
                    <CheckboxGroup
                      legend={legend}
                      value={picks[g.id] || []}
                      max={g.max}
                      onChange={(v) => {
                        setPicks((p) => ({ ...p, [g.id]: v }));
                        setMissing((m) => m.filter((x) => x !== g.id));
                        selectOptionImage(g.id, v);
                      }}
                      options={opt(g)}
                    />
                  ) : (
                    <RadioGroup
                      legend={legend}
                      value={(picks[g.id] || [])[0] || ""}
                      onChange={(v) => {
                        setPicks((p) => ({ ...p, [g.id]: [v] }));
                        setMissing((m) => m.filter((x) => x !== g.id));
                        selectOptionImage(g.id, [v]);
                      }}
                      options={opt(g)}
                    />
                  )}
                  {missing.includes(g.id) ? (
                    <p className="u-error mt-2">Choose one to continue.</p>
                  ) : null}
                </div>
              );
            })}
          </div>

          {err ? (
            <Alert tone="error" className="mt-6">
              {err}
            </Alert>
          ) : null}

          <div className="guest-sticky-cta sticky bottom-0 z-10 -mx-5 mt-8 px-5 pb-[calc(12px+var(--safe-b))] pt-4">
            <div className="flex items-center gap-3">
              <Stepper
                size="sm"
                label={`Quantity of ${item.name}`}
                value={Math.min(qty, maxQty)}
                min={1}
                max={maxQty}
                onChange={setQty}
              />
              <Button className="min-w-0 flex-1" loading={busy} onClick={add}>
                Add · {money(lineTotal, cur)}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
