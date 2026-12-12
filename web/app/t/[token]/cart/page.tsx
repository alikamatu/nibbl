"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useGuest } from "@/components/guest/GuestFrame";
import { computeTipCents, type TipChoice, TipSelector } from "@/components/guest/TipSelector";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ChipGroup,
  EmptyState,
  Field,
  Input,
  LinkButton,
  RadioGroup,
  Sheet,
  Skeleton,
  Stepper,
  useToast,
} from "@/components/ui";
import { IconChevronRight, IconOrders, IconTicket } from "@/components/ui/icons";
import { api, saveGuest } from "@/lib/api";
import { money, when } from "@/lib/format";

const orderStatusLabel: Record<string, string> = {
  awaiting_payment: "Awaiting payment",
  new: "Order confirmed",
  preparing: "Preparing",
  ready: "Ready to serve",
  served: "Served",
};
const orderStatusTone = (s: string) =>
  s === "ready"
    ? "lime"
    : s === "preparing" || s === "awaiting_payment"
      ? "amber"
      : s === "served"
        ? "green"
        : "blue";
const payStatusLabel = (s: string) =>
  s === "paid"
    ? "Paid"
    : s === "pay_later"
      ? "Pay at counter"
      : s === "partial"
        ? "Partially paid"
        : "Unpaid";
const payStatusTone = (s: string) =>
  s === "paid" ? "green" : s === "pay_later" || s === "partial" ? "amber" : "neutral";

type CouponPreview = {
  code: string;
  offer: string;
  terms: string;
  kind: string;
  value: number;
  maxDiscount: number;
  discount: number;
  subtotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
};

export default function CartPage() {
  const { data, token, reload, guestToken } = useGuest();
  const router = useRouter();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [applied, setApplied] = useState<CouponPreview | null>(null);
  const [couponErr, setCouponErr] = useState("");
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestConsent, setGuestConsent] = useState(true);
  const [payMode, setPayMode] = useState<"pay_now" | "pay_later">("pay_now");
  const [payChannel, setPayChannel] = useState<"any" | "mobile_money" | "card">("any");
  const [tipChoice, setTipChoice] = useState<TipChoice>("none");
  const [customTip, setCustomTip] = useState("");
  const [confirmCounterOpen, setConfirmCounterOpen] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  const subLive = (data?.cart.lines || []).reduce((n, l) => n + l.lineTotal, 0);

  async function applyCoupon(raw?: string) {
    const target = (raw ?? code).trim().toUpperCase();
    if (!target) {
      setApplied(null);
      setCouponErr("");
      return;
    }
    setApplyingCoupon(true);
    setCouponErr("");
    try {
      const res = await api<CouponPreview>(`/api/t/${token}/coupons/preview`, {
        method: "POST",
        token: guestToken,
        body: JSON.stringify({ code: target }),
      });
      setCode(res.code);
      setApplied(res);
      setCouponErr("");
    } catch (e) {
      setApplied(null);
      setCouponErr(e instanceof Error ? e.message : "We couldn't apply that code.");
    } finally {
      setApplyingCoupon(false);
    }
  }

  useEffect(() => {
    if (!applied || subLive <= 0) return;
    if (applied.subtotal === subLive) return;
    applyCoupon(applied.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subLive]);

  if (!data)
    return (
      <div className="grid gap-3 pt-2">
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-[220px] rounded-[24px]" />
      </div>
    );
  const cur = data.restaurant.currency;
  const lines = data.cart.lines;
  const orders = data.orders || [];
  const sub = subLive;
  const discountAmount = applied ? applied.discount : 0;
  const estService = applied
    ? applied.serviceCharge
    : data.restaurant.serviceChargeBps > 0
      ? Math.floor((sub * data.restaurant.serviceChargeBps + 5000) / 10000)
      : 0;
  const estTax = applied
    ? applied.tax
    : data.restaurant.taxBps > 0
      ? Math.floor((sub * data.restaurant.taxBps + 5000) / 10000)
      : 0;
  const tipAmount = computeTipCents(sub, tipChoice, customTip);
  const estTotal = (applied ? applied.total : sub + estService + estTax) + tipAmount;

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
  async function checkout(mode: "pay_now" | "pay_later" | "split") {
    setErr("");
    setBusy(mode);
    try {
      let activeGuestToken = guestToken;
      let receiptEmail = data?.guest?.email || guestEmail.trim();
      const hasNewContact = !data?.guest && (guestPhone.trim() !== "" || guestEmail.trim() !== "");
      if (hasNewContact) {
        const reg = await api<{ token?: string; guest?: { name?: string; email?: string } }>(
          `/api/t/${token}/register`,
          {
            method: "POST",
            body: JSON.stringify({
              name: guestName.trim(),
              phone: guestPhone.trim(),
              email: guestEmail.trim(),
              consent: guestConsent,
            }),
          }
        );
        if (reg.token) {
          activeGuestToken = reg.token;
          saveGuest(token, reg.token, reg.guest?.name || guestName.trim());
        }
        if (reg.guest?.email) receiptEmail = reg.guest.email;
      }

      const order = await api<{ id: string }>(`/api/t/${token}/orders`, {
        method: "POST",
        token: activeGuestToken,
        body: JSON.stringify({ couponCode: code.trim(), tip: tipAmount }),
      });
      if (mode === "split") {
        await reload();
        router.push(`/t/${token}/order/${order.id}#split`);
        return;
      }
      const res = await api<{ authorizationUrl?: string }>(
        `/api/t/${token}/orders/${order.id}/pay`,
        {
          method: "POST",
          body: JSON.stringify({
            method: mode === "pay_later" ? "pay_later" : "paystack",
            channel: payChannel === "any" ? "" : payChannel,
            email: receiptEmail,
          }),
        }
      );
      if (res.authorizationUrl) {
        const url = new URL(res.authorizationUrl);
        if (url.pathname === "/pay/mock") {
          url.searchParams.set("token", token);
          url.searchParams.set("order", order.id);
        }
        window.location.href = url.toString();
        return;
      }
      await reload();
      setConfirmCounterOpen(false);
      router.push(`/t/${token}/order/${order.id}`);
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "That didn't go through. Please try again, or tap Call for a waiter."
      );
      setConfirmCounterOpen(false);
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

      {lines.length === 0 && orders.length === 0 ? (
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
          {lines.length > 0 ? (
            <>
              {orders.length > 0 ? <p className="label mt-6 text-slate">Ready to send</p> : null}
              <ul className="u-surface dash-list mt-3 overflow-hidden">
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
                  error={couponErr}
                  aside={
                    saved && code !== saved.code ? (
                      <button
                        type="button"
                        className="u-btn u-btn-link !text-[14px]"
                        onClick={() => {
                          setCode(saved.code);
                          applyCoupon(saved.code);
                        }}
                      >
                        Use {saved.code}
                      </button>
                    ) : null
                  }
                >
                  <div className="flex gap-2">
                    <div className="min-w-0 flex-1">
                      <Input
                        start={<IconTicket size={18} />}
                        className="font-mono uppercase tracking-wider"
                        value={code}
                        onChange={(e) => {
                          const next = e.target.value.toUpperCase().replace(/\s/g, "");
                          setCode(next);
                          setCouponErr("");
                          if (applied && next !== applied.code) setApplied(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyCoupon();
                          }
                        }}
                        placeholder="AMA-7K4Q or FRIDAY15"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={24}
                      />
                    </div>
                    <Button
                      type="button"
                      variant={applied ? "soft" : "dark"}
                      loading={applyingCoupon}
                      disabled={!code.trim()}
                      onClick={() => applyCoupon()}
                    >
                      {applied ? "Re-check" : "Apply"}
                    </Button>
                  </div>
                </Field>
                {applied ? (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#22a06b]/25 bg-[#22a06b]/10 px-3.5 py-2.5 text-[13.5px] text-[#116443]">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {applied.code} applied · {applied.offer} (−{money(applied.discount, cur)})
                      </p>
                      {applied.terms ? (
                        <p className="text-[12px] opacity-80">{applied.terms}</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="text-[12.5px] font-semibold underline underline-offset-2"
                      onClick={() => {
                        setApplied(null);
                        setCode("");
                        setCouponErr("");
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="mt-5">
                <TipSelector
                  subtotal={sub}
                  currency={cur}
                  choice={tipChoice}
                  customMajor={customTip}
                  onChoiceChange={setTipChoice}
                  onCustomChange={setCustomTip}
                />
              </div>

              <div className="mt-6 grid gap-1.5">
                <div className="flex justify-between text-[14px] text-slate">
                  <span>Subtotal</span>
                  <span className="money">{money(sub, cur)}</span>
                </div>
                {discountAmount > 0 ? (
                  <div className="flex justify-between text-[14px] font-medium text-[#116443]">
                    <span>Discount ({applied?.code})</span>
                    <span className="money">−{money(discountAmount, cur)}</span>
                  </div>
                ) : null}
                {estService > 0 ? (
                  <div className="flex justify-between text-[14px] text-slate">
                    <span>Service charge</span>
                    <span className="money">{money(estService, cur)}</span>
                  </div>
                ) : null}
                {estTax > 0 ? (
                  <div className="flex justify-between text-[14px] text-slate">
                    <span>{data.restaurant.taxLabel || "Tax"}</span>
                    <span className="money">{money(estTax, cur)}</span>
                  </div>
                ) : null}
                {tipAmount > 0 ? (
                  <div className="flex justify-between text-[14px] text-slate">
                    <span>Tip</span>
                    <span className="money">{money(tipAmount, cur)}</span>
                  </div>
                ) : null}
                <div className="guest-total mt-1">
                  <span>{code.trim() && !applied ? "Estimated total" : "Total"}</span>
                  <span className="money">{money(estTotal, cur)}</span>
                </div>
                {code.trim() && !applied ? (
                  <p className="text-[13px] text-slate">
                    Tap Apply to preview your discount before paying.
                  </p>
                ) : null}
              </div>

              <div className="mt-6">
                {data.guest ? (
                  <div className="u-surface flex items-center justify-between gap-3 px-4 py-3 text-[14px]">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        Ordering as {data.guest.name || data.guest.phone || data.guest.email}
                      </p>
                      <p className="truncate text-[12.5px] text-slate">
                        {[data.guest.phone, data.guest.email].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <Badge tone="green" dot>
                      Saved
                    </Badge>
                  </div>
                ) : (
                  <section className="u-surface grid gap-3.5 p-4">
                    <div>
                      <p className="font-heading text-[16px] font-bold">Your details</p>
                      <p className="mt-0.5 text-[13px] text-slate">
                        Optional — add your phone or email to get your digital receipt and track
                        rewards.
                      </p>
                    </div>
                    <Field label="Your name" optional>
                      <Input
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Ama Mensah"
                        autoComplete="name"
                        maxLength={80}
                      />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Phone" optional>
                        <Input
                          type="tel"
                          inputMode="tel"
                          value={guestPhone}
                          onChange={(e) => setGuestPhone(e.target.value)}
                          placeholder="024 000 0000"
                          autoComplete="tel"
                        />
                      </Field>
                      <Field label="Email" optional>
                        <Input
                          type="email"
                          inputMode="email"
                          value={guestEmail}
                          onChange={(e) => setGuestEmail(e.target.value)}
                          placeholder="ama@example.com"
                          autoComplete="email"
                        />
                      </Field>
                    </div>
                    <Checkbox
                      checked={guestConsent}
                      onChange={setGuestConsent}
                      label={`Yes, ${data.restaurant.name} can send me offers and updates.`}
                    />
                  </section>
                )}
              </div>

              <div className="mt-6 grid gap-3">
                <RadioGroup
                  legend="How would you like to pay?"
                  value={payMode}
                  onChange={setPayMode}
                  options={[
                    {
                      value: "pay_now",
                      label: "Pay now",
                      description:
                        "Card or Mobile Money via Paystack. Confirm payment first to send your order to the kitchen.",
                    },
                    {
                      value: "pay_later",
                      label: "Pay at the counter",
                      description:
                        "Confirm your order now and settle at the counter when you're ready.",
                    },
                  ]}
                />
                {payMode === "pay_now" ? (
                  <div className="pl-1">
                    <ChipGroup
                      label="Payment channel"
                      value={payChannel}
                      onChange={setPayChannel}
                      options={[
                        { value: "any", label: "Card or MoMo" },
                        { value: "mobile_money", label: "Mobile Money" },
                        { value: "card", label: "Card" },
                      ]}
                    />
                  </div>
                ) : null}
              </div>

              {err ? (
                <Alert tone="error" className="mt-4">
                  {err}
                </Alert>
              ) : null}

              <div className="mt-5 grid gap-2">
                {payMode === "pay_now" ? (
                  <Button
                    size="lg"
                    block
                    disabled={!!busy && busy !== "pay_now"}
                    loading={busy === "pay_now"}
                    loadingText="Opening payment…"
                    onClick={() => checkout("pay_now")}
                  >
                    Continue to payment · {money(estTotal, cur)}
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    block
                    disabled={!!busy}
                    onClick={() => {
                      setErr("");
                      setConfirmCounterOpen(true);
                    }}
                  >
                    Review &amp; confirm order · {money(estTotal, cur)}
                  </Button>
                )}
                <button
                  type="button"
                  className="u-btn u-btn-link mt-1 h-10 w-full !text-[14px]"
                  disabled={!!busy}
                  onClick={() => checkout("split")}
                >
                  {busy === "split" ? "Preparing split bill…" : "Split the bill with your table"}
                </button>
              </div>

              <Sheet
                open={confirmCounterOpen}
                onClose={() => {
                  if (!busy) setConfirmCounterOpen(false);
                }}
                title="Confirm your order"
                description={`Your order will be sent straight to the kitchen for ${data.table.label}, and you'll pay at the counter.`}
                variant="sheet"
              >
                <div className="grid gap-4 pb-2">
                  <ul className="grid gap-2 border-y border-[var(--guest-line,rgba(11,31,51,0.08))] py-3">
                    {lines.map((l) => (
                      <li key={l.id} className="flex justify-between gap-3 text-[14px]">
                        <span className="min-w-0 truncate">
                          <span className="mr-1.5 font-mono text-[12px] text-slate">{l.qty}×</span>
                          {l.name}
                        </span>
                        <span className="money shrink-0">{money(l.lineTotal, cur)}</span>
                      </li>
                    ))}
                  </ul>
                  {discountAmount > 0 ? (
                    <div className="flex items-center justify-between text-[14px] font-medium text-[#116443]">
                      <span>Coupon ({applied?.code})</span>
                      <span className="money">−{money(discountAmount, cur)}</span>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between text-[15px] font-semibold">
                    <span>Pay at the counter</span>
                    <span className="money font-heading text-[18px] font-bold">
                      {money(estTotal, cur)}
                    </span>
                  </div>
                  <div className="grid gap-2 pt-1">
                    <Button
                      size="lg"
                      block
                      loading={busy === "pay_later"}
                      loadingText="Confirming order…"
                      onClick={() => checkout("pay_later")}
                    >
                      Confirm order
                    </Button>
                    <Button
                      size="lg"
                      variant="soft"
                      block
                      disabled={busy === "pay_later"}
                      onClick={() => setConfirmCounterOpen(false)}
                    >
                      Go back
                    </Button>
                  </div>
                </div>
              </Sheet>
            </>
          ) : null}

          {orders.length > 0 ? (
            <section className={lines.length > 0 ? "mt-10 grid gap-3" : "mt-6 grid gap-3"}>
              <div className="flex items-center justify-between gap-2">
                <p className="label text-slate">
                  {orders.length === 1
                    ? "Placed at this table"
                    : `${orders.length} orders at this table`}
                </p>
                {lines.length === 0 ? (
                  <LinkButton href={`/t/${token}`} size="sm" variant="soft">
                    Add more
                  </LinkButton>
                ) : null}
              </div>

              {orders.map((o) => (
                <article key={o.id} className="u-surface grid gap-3.5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={orderStatusTone(o.status)}>
                          {orderStatusLabel[o.status] || o.status}
                        </Badge>
                        <Badge tone={payStatusTone(o.paymentStatus)} dot>
                          {payStatusLabel(o.paymentStatus)}
                        </Badge>
                      </div>
                      <p className="mt-1.5 font-mono text-[12px] text-slate">
                        {[o.number, when(o.createdAt)].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <span className="money shrink-0 font-heading text-[18px] font-bold">
                      {money(o.total, cur)}
                    </span>
                  </div>

                  <ul className="grid gap-2 border-t border-[var(--guest-line,rgba(11,31,51,0.06))] pt-3">
                    {o.lines.map((l) => {
                      const thumb =
                        l.photoUrl || data.items.find((it) => it.id === l.itemId)?.photoUrl || "";
                      return (
                        <li key={l.id} className="flex items-center gap-2.5">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt=""
                              width={40}
                              height={40}
                              loading="lazy"
                              decoding="async"
                              className="h-10 w-10 shrink-0 rounded-[11px] bg-[#eef2f7] object-cover"
                            />
                          ) : null}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] font-semibold">
                              <span className="mr-1.5 font-mono text-[12px] text-slate">
                                {l.qty}×
                              </span>
                              {l.name}
                            </p>
                            {l.modifiers?.length ? (
                              <p className="truncate text-[12px] text-slate">
                                {l.modifiers.map((m) => m.name).join(", ")}
                              </p>
                            ) : null}
                          </div>
                          <span className="money shrink-0 text-[13px] text-slate">
                            {money(l.lineTotal, cur)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  <LinkButton
                    href={`/t/${token}/order/${o.id}`}
                    variant={o.paymentStatus === "paid" ? "soft" : "primary"}
                    block
                    trailing={<IconChevronRight size={16} />}
                  >
                    {o.status === "awaiting_payment"
                      ? "Complete payment to send"
                      : o.paymentStatus === "paid"
                        ? "View receipt & details"
                        : "Track & pay order"}
                  </LinkButton>
                </article>
              ))}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
