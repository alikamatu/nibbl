"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useGuest } from "@/components/guest/GuestFrame";
import {
  Alert,
  Button,
  EmptyState,
  Field,
  Input,
  LinkButton,
  Skeleton,
  Stepper,
  useToast,
} from "@/components/ui";
import { IconOrders, IconTicket } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

export default function CartPage() {
  const { data, token, reload, guestToken } = useGuest();
  const router = useRouter();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  if (!data)
    return (
      <div className="grid gap-3 pt-2">
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-[220px] rounded-[24px]" />
      </div>
    );
  const cur = data.restaurant.currency;
  const lines = data.cart.lines;
  const sub = lines.reduce((n, l) => n + l.lineTotal, 0);

  async function qty(id: string, name: string, next: number) {
    setBusy(id);
    try {
      if (next <= 0) {
        await api(`/api/t/${token}/cart/lines/${id}`, { method: "DELETE" });
        toast.info(`${name} removed.`);
      } else
        await api(`/api/t/${token}/cart/lines/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ qty: next }),
        });
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy("");
    }
  }
  async function place() {
    setErr("");
    setBusy("place");
    try {
      const order = await api<{ id: string }>(`/api/t/${token}/orders`, {
        method: "POST",
        token: guestToken,
        body: JSON.stringify({ couponCode: code.trim() }),
      });
      router.push(`/t/${token}/order/${order.id}`);
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "That didn't go through. Please try again, or tap Call for a waiter."
      );
      setBusy("");
    }
  }

  const saved = data.guest?.coupons?.[0];

  return (
    <div>
      <p className="label text-scan">{data.table.label}</p>
      <h1 className="guest-title mt-2">Your table&apos;s order</h1>
      <p className="mt-2 text-[15px] text-slate">
        Everyone at {data.table.label} adds to one order.
      </p>

      {lines.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<IconOrders size={26} />}
          title="Nothing here yet"
          action={
            <LinkButton href={`/t/${token}`} variant="dark">
              See the menu
            </LinkButton>
          }
        >
          Add something from the menu and it shows up here for the whole table.
        </EmptyState>
      ) : (
        <>
          <ul className="u-surface dash-list mt-6 overflow-hidden">
            {lines.map((l) => {
              const thumb =
                l.photoUrl || data.items.find((it) => it.id === l.itemId)?.photoUrl || "";
              return (
                <li key={l.id} className="grid gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt=""
                          width={52}
                          height={52}
                          loading="lazy"
                          decoding="async"
                          className="h-[52px] w-[52px] shrink-0 rounded-[14px] bg-[#eef2f7] object-cover"
                        />
                      ) : null}
                      <div className="min-w-0">
                        <p className="font-semibold leading-6">{l.name}</p>
                        {l.modifiers?.length ? (
                          <p className="text-[13px] leading-5 text-slate">
                            {l.modifiers.map((m) => m.name).join(", ")}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <span className="money shrink-0 text-[15px] font-semibold">
                      {money(l.lineTotal, cur)}
                    </span>
                  </div>
                  <Stepper
                    size="sm"
                    label={`Quantity of ${l.name}`}
                    value={l.qty}
                    min={0}
                    max={20}
                    busy={busy === l.id}
                    onChange={(n) => qty(l.id, l.name, n)}
                  />
                </li>
              );
            })}
          </ul>

          <div className="mt-6">
            <Field
              label="Coupon code"
              optional
              aside={
                saved && code !== saved.code ? (
                  <button
                    type="button"
                    className="u-btn u-btn-link !text-[14px]"
                    onClick={() => setCode(saved.code)}
                  >
                    Use {saved.code}
                  </button>
                ) : null
              }
            >
              <Input
                start={<IconTicket size={18} />}
                className="font-mono uppercase tracking-wider"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s/g, ""))}
                placeholder="AMA-7K4Q"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                maxLength={20}
              />
            </Field>
          </div>

          <div className="mt-6 grid gap-1">
            <div className="guest-total">
              <span>Subtotal</span>
              <span className="money">{money(sub, cur)}</span>
            </div>
            <p className="text-[13px] text-slate">Service and tax are added when you place it.</p>
          </div>

          {err ? (
            <Alert tone="error" className="mt-4">
              {err}
            </Alert>
          ) : null}

          <Button
            size="lg"
            block
            className="mt-5"
            loading={busy === "place"}
            loadingText="Sending to the kitchen…"
            onClick={place}
          >
            Place order
          </Button>
        </>
      )}
    </div>
  );
}
