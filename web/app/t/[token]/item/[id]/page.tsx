"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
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
import { IconArrowLeft, IconImage } from "@/components/ui/icons";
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
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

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
      label: o.name,
      aside: o.price ? `+${money(o.price, cur)}` : undefined,
    }));

  return (
    <div>
      <div className="guest-hero -mt-2">
        {item.photoUrl ? (
          <img src={item.photoUrl} alt="" />
        ) : (
          <div className="grid h-full place-items-center text-[#94a2b3]">
            <IconImage size={40} />
          </div>
        )}
        <Link
          href={`/t/${token}`}
          className="u-btn u-btn-white u-btn-sm u-btn-icon absolute left-4 top-4"
          aria-label="Back to the menu"
        >
          <IconArrowLeft size={18} />
        </Link>
      </div>

      <div className="mt-5 flex items-start justify-between gap-4">
        <h1 className="guest-title !text-[32px]">{item.name}</h1>
        <span className="money shrink-0 pt-1.5 text-[17px] font-semibold">
          {money(item.price, cur)}
        </span>
      </div>
      {item.description ? (
        <p className="mt-2 text-[16px] leading-[25px] text-slate">{item.description}</p>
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

          <div className="sticky bottom-0 z-10 -mx-5 mt-8 px-5 pb-[calc(12px+var(--safe-b))] pt-4 [background:linear-gradient(to_top,#f6f8fb_75%,rgba(246,248,251,0))]">
            <div className="flex items-center gap-3">
              <Stepper
                size="sm"
                label={`Quantity of ${item.name}`}
                value={qty}
                min={1}
                max={20}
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
