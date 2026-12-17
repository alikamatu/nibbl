"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PlaceSearch, type Place } from "@/components/geo/PlaceSearch";
import { useStore, type Mode } from "@/components/store/StoreFrame";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  Input,
  RadioGroup,
  Segmented,
  Select,
  Stepper,
  Textarea,
} from "@/components/ui";
import {
  IconArrowLeft,
  IconBag,
  IconBike,
  IconCrosshair,
  IconPin,
  IconX,
} from "@/components/ui/icons";
import { api, ApiError } from "@/lib/api";
import { money } from "@/lib/format";
import { currentLocation, km, straightKm } from "@/lib/geo";

type Quote = {
  lines: { id: string; itemId: string; name: string; qty: number; lineTotal: number }[];
  problems: { index: number; itemId: string; message: string }[];
  subtotal: number;
  discount: number;
  couponLabel?: string;
  couponError?: string;
  tax: number;
  taxLabel: string;
  deliveryFee: number;
  total: number;
  minOrder: number;
  belowMinimum: number;
  delivery?: {
    branchId: string;
    branchName: string;
    distanceKm: number;
    fee: number;
    etaMinutes: number;
    accepting: boolean;
    slots?: string[];
  };
  deliveryError?: string;
};

type Me = { name: string; phone: string; email: string };
const ME_KEY = "nibbl.store.me";

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export default function Checkout() {
  const { slug, data, lines, setQty, remove, clear, mode, setMode, place, setPlace, reload } =
    useStore();
  const [branchId, setBranchId] = useState("");
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [me, setMe] = useState<Me>({ name: "", phone: "", email: "" });
  const [notes, setNotes] = useState("");
  const [consent, setConsent] = useState(false);
  const [when, setWhen] = useState("asap");
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState("");
  const [locating, setLocating] = useState(false);
  const [locErr, setLocErr] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [formErr, setFormErr] = useState("");
  const [paying, setPaying] = useState<"" | "card" | "mobile_money">("");

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(ME_KEY) || "null");
      if (saved)
        setMe({ name: saved.name || "", phone: saved.phone || "", email: saved.email || "" });
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    if (place && !address) setAddress(place.label);
    // Only when a new place is chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);

  // Pickup branches, nearest first when we know where the customer is.
  const branches = useMemo(() => {
    const list = [...(data?.branches || [])];
    if (place) list.sort((a, b) => dist(a) - dist(b));
    return list;
    function dist(b: (typeof list)[number]) {
      return b.location && place ? straightKm(place.location, b.location) : 1e9;
    }
  }, [data, place]);
  const pickupBranch =
    branches.find((b) => b.id === branchId) || branches.find((b) => b.accepting) || branches[0];

  const payload = useCallback(
    () => ({
      type: mode,
      branchId: mode === "pickup" ? pickupBranch?.id : "",
      location: mode === "delivery" ? place?.location : undefined,
      lines: lines.map((l) => ({
        itemId: l.itemId,
        qty: l.qty,
        modifiers: l.modifiers.map((m) => ({ groupId: m.groupId, optionId: m.optionId })),
      })),
      couponCode: coupon,
    }),
    [mode, pickupBranch, place, lines, coupon]
  );

  // Re-price whenever the basket, method or address changes.
  useEffect(() => {
    if (!data || !lines.length) {
      setQuote(null);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const q = await api<Quote>(`/api/s/${slug}/quote`, {
          method: "POST",
          body: JSON.stringify(payload()),
          signal: ctrl.signal,
        });
        setQuote(q);
        setQuoteErr("");
      } catch (e) {
        if (!ctrl.signal.aborted)
          setQuoteErr(e instanceof Error ? e.message : "Prices didn't load.");
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [data, slug, lines, payload]);

  const slots = (mode === "delivery" ? quote?.delivery?.slots : pickupBranch?.slots) || [];
  const acceptingNow = mode === "delivery" ? quote?.delivery?.accepting : pickupBranch?.accepting;
  useEffect(() => {
    if (when !== "asap" && !slots.includes(when))
      setWhen(acceptingNow ? "asap" : slots[0] || "asap");
    else if (when === "asap" && acceptingNow === false && slots.length) setWhen(slots[0]);
  }, [slots, when, acceptingNow]);

  const search = useCallback(
    (q: string, signal: AbortSignal) =>
      api<Place[]>(`/api/s/${slug}/places?q=${encodeURIComponent(q)}`, { signal }),
    [slug]
  );

  async function useMyLocation() {
    setLocating(true);
    setLocErr("");
    try {
      const p = await currentLocation();
      const named = await api<Place>(
        `/api/s/${slug}/places/reverse?lat=${p.lat}&lng=${p.lng}`
      ).catch(() => ({
        label: "My current location",
        name: "My current location",
        lat: p.lat,
        lng: p.lng,
      }));
      setPlace({ label: named.label, location: p });
      setAddress(named.label === "Pinned location" ? "" : named.label);
    } catch (e) {
      setLocErr(e instanceof Error ? e.message : "We couldn't find your location.");
    } finally {
      setLocating(false);
    }
  }

  function check(): boolean {
    const next: Record<string, string> = {};
    if (!me.name.trim()) next.name = "Add your name.";
    if (me.phone.replace(/\D/g, "").length < 9)
      next.phone = "Add a phone number we can reach you on.";
    if (me.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(me.email.trim()))
      next.email = "That email doesn't look right.";
    if (mode === "delivery") {
      if (!place) next.place = "Choose your address, or use your current location.";
      if (!address.trim()) next.address = "Add the street or house.";
      if (!landmark.trim()) next.landmark = "Add a landmark so the rider can find you.";
    }
    setErrs(next);
    return Object.keys(next).length === 0;
  }

  async function payWith(channel: "card" | "mobile_money") {
    setFormErr("");
    if (!check()) {
      setFormErr("Check the details marked above.");
      return;
    }
    setPaying(channel);
    localStorage.setItem(ME_KEY, JSON.stringify(me));
    try {
      const order = await api<{ order: { id: string }; key: string }>(`/api/s/${slug}/orders`, {
        method: "POST",
        body: JSON.stringify({
          ...payload(),
          address,
          landmark,
          name: me.name,
          phone: me.phone,
          email: me.email,
          notes,
          consent,
          when,
        }),
      });
      // Keep the tracking link even if payment is interrupted.
      const mine = JSON.parse(localStorage.getItem(`nibbl.store.${slug}.orders`) || "[]");
      localStorage.setItem(
        `nibbl.store.${slug}.orders`,
        JSON.stringify(
          [{ id: order.order.id, key: order.key, at: Date.now() }, ...mine].slice(0, 10)
        )
      );
      clear();
      const pay = await api<{ authorizationUrl?: string }>(
        `/api/s/${slug}/orders/${order.order.id}/pay`,
        {
          method: "POST",
          body: JSON.stringify({ key: order.key, channel, email: me.email }),
        }
      );
      const track = `/order/${slug}/track/${order.order.id}?key=${encodeURIComponent(order.key)}`;
      window.location.assign(pay.authorizationUrl || track);
    } catch (e) {
      if (e instanceof ApiError && e.code === "cart_changed") void reload();
      setFormErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
      setPaying("");
    }
  }

  if (!data) return null;
  const cur = data.restaurant.currency;
  if (!lines.length) {
    return (
      <EmptyState
        className="mt-6"
        icon={<IconBag size={26} />}
        title="Your basket is empty"
        action={
          <Link className="u-btn u-btn-primary" href={`/order/${slug}`}>
            See the menu
          </Link>
        }
      >
        Add something from the menu to order.
      </EmptyState>
    );
  }
  const problem = (i: number) => quote?.problems.find((p) => p.index === i)?.message;
  const blocked =
    !quote ||
    quote.problems.length > 0 ||
    quote.belowMinimum > 0 ||
    (mode === "delivery" && !quote.delivery) ||
    (!acceptingNow && when === "asap");

  return (
    <div className="grid gap-6 pb-8">
      <Link href={`/order/${slug}`} className="u-btn u-btn-ghost u-btn-sm -ml-3 justify-self-start">
        <IconArrowLeft size={18} />
        <span>Menu</span>
      </Link>
      <h1 className="guest-title !text-[30px]">Your order</h1>

      <section aria-label="Basket">
        <ul className="u-surface dash-list overflow-hidden">
          {lines.map((l, i) => (
            <li key={l.key} className="grid gap-2 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{l.name}</p>
                  {l.modifiers.length ? (
                    <p className="text-[13px] text-slate">
                      {l.modifiers.map((m) => m.name).join(", ")}
                    </p>
                  ) : null}
                </div>
                <span className="money shrink-0 whitespace-nowrap text-[15px] font-semibold">
                  {money(l.unitPrice * l.qty, cur)}
                </span>
              </div>
              {problem(i) ? <p className="u-error">{problem(i)}</p> : null}
              <div className="flex items-center justify-between gap-3">
                <Stepper
                  value={l.qty}
                  min={1}
                  max={20}
                  size="sm"
                  onChange={(q) => setQty(l.key, q)}
                  label={`Quantity of ${l.name}`}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  leading={<IconX size={16} />}
                  aria-label={`Remove ${l.name}`}
                  onClick={() => remove(l.key)}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="grid gap-4" aria-label="Pickup or delivery">
        {data.pickup && data.delivery ? (
          <Segmented
            label="How you'll get your order"
            value={mode}
            onChange={(m: Mode) => setMode(m)}
            className="w-full"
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
        ) : null}

        {mode === "delivery" ? (
          <div className="grid gap-3">
            <h2 className="font-heading text-[19px] font-bold">Where to deliver</h2>
            {place ? (
              <div className="u-surface flex items-start gap-3 p-4">
                <IconPin size={20} className="mt-0.5 shrink-0 text-scan" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{place.label}</p>
                  {quote?.delivery ? (
                    <p className="text-[13px] text-slate">
                      From {quote.delivery.branchName} · {km(quote.delivery.distanceKm)} ·{" "}
                      {quote.delivery.fee ? money(quote.delivery.fee, cur) : "Free delivery"}
                    </p>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPlace(null);
                    setAddress("");
                  }}
                >
                  Change
                </Button>
              </div>
            ) : (
              <>
                <Button
                  variant="soft"
                  leading={<IconCrosshair size={18} />}
                  loading={locating}
                  onClick={useMyLocation}
                >
                  Use my current location
                </Button>
                {data.addressSearch ? (
                  <Field label="Or search for your address" error={errs.place}>
                    <PlaceSearch
                      search={search}
                      onPick={(p) =>
                        setPlace({ label: p.label, location: { lat: p.lat, lng: p.lng } })
                      }
                    />
                  </Field>
                ) : errs.place ? (
                  <p className="u-error">{errs.place}</p>
                ) : null}
                {locErr ? <Alert tone="warning">{locErr}</Alert> : null}
              </>
            )}
            {quote?.deliveryError ? <Alert tone="warning">{quote.deliveryError}</Alert> : null}
            {place ? (
              <>
                <Field label="House, street or building" error={errs.address}>
                  <Input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    maxLength={200}
                    autoComplete="street-address"
                  />
                </Field>
                <Field
                  label="Landmark or directions"
                  error={errs.landmark}
                  hint="E.g. “Blue gate opposite the Total station”."
                >
                  <Input
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    maxLength={120}
                  />
                </Field>
              </>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-3">
            <h2 className="font-heading text-[19px] font-bold">Where to collect</h2>
            {branches.length > 1 ? (
              <RadioGroup
                legend="Branch"
                srLegend
                value={pickupBranch?.id || ""}
                onChange={setBranchId}
                options={branches.map((b) => ({
                  value: b.id,
                  label: b.name,
                  description: [
                    b.address,
                    place && b.location ? km(straightKm(place.location, b.location)) + " away" : "",
                    b.accepting ? "" : b.reason,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                }))}
              />
            ) : pickupBranch ? (
              <div className="u-surface p-4">
                <p className="font-semibold">{pickupBranch.name}</p>
                <p className="text-[14px] text-slate">{pickupBranch.address}</p>
                {!pickupBranch.accepting && pickupBranch.reason ? (
                  <Badge tone="amber" className="mt-2">
                    {pickupBranch.reason}
                  </Badge>
                ) : null}
              </div>
            ) : null}
          </div>
        )}

        {slots.length || acceptingNow === false ? (
          <Field label="When">
            <Select
              value={when}
              onChange={setWhen}
              sheetTitle="When"
              options={[
                ...(acceptingNow ? [{ value: "asap", label: "As soon as possible" }] : []),
                ...slots.map((s) => ({ value: s, label: `Today at ${timeLabel(s)}` })),
              ]}
            />
          </Field>
        ) : null}
        {data.instructions && mode === "pickup" ? (
          <Alert tone="info">{data.instructions}</Alert>
        ) : null}
      </section>

      <section className="grid gap-4" aria-label="Your details">
        <h2 className="font-heading text-[19px] font-bold">Your details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={errs.name}>
            <Input
              value={me.name}
              onChange={(e) => setMe({ ...me, name: e.target.value })}
              autoComplete="name"
              maxLength={60}
            />
          </Field>
          <Field label="Phone" error={errs.phone} hint="For updates and the rider.">
            <Input
              type="tel"
              inputMode="tel"
              value={me.phone}
              onChange={(e) => setMe({ ...me, phone: e.target.value })}
              autoComplete="tel"
              maxLength={20}
            />
          </Field>
        </div>
        <Field label="Email" optional error={errs.email} hint="For your receipt.">
          <Input
            type="email"
            inputMode="email"
            value={me.email}
            onChange={(e) => setMe({ ...me, email: e.target.value })}
            autoComplete="email"
          />
        </Field>
        <Field label="Notes for the kitchen" optional>
          <Textarea
            rows={2}
            maxLength={300}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
        <Checkbox
          label={`Send me offers from ${data.restaurant.name}`}
          description="Now and then, by text or email. Stop any time."
          checked={consent}
          onChange={setConsent}
        />
      </section>

      <section className="grid gap-3" aria-label="Coupon">
        <div className="flex gap-2">
          <Input
            aria-label="Coupon code"
            placeholder="Coupon code"
            value={couponInput}
            onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
            maxLength={24}
            wrapClassName="flex-1"
          />
          <Button
            variant="soft"
            onClick={() => setCoupon(couponInput.trim())}
            disabled={!couponInput.trim()}
          >
            Apply
          </Button>
        </div>
        {quote?.couponError ? <p className="u-error">{quote.couponError}</p> : null}
        {quote?.couponLabel ? <Badge tone="green">{quote.couponLabel} applied</Badge> : null}
      </section>

      <section className="u-surface grid gap-2 p-5" aria-label="Total">
        {quote ? (
          <>
            <Row label="Subtotal" value={money(quote.subtotal, cur)} />
            {quote.discount ? (
              <Row label="Discount" value={`−${money(quote.discount, cur)}`} />
            ) : null}
            {mode === "delivery" && quote.delivery ? (
              <Row
                label="Delivery"
                value={quote.deliveryFee ? money(quote.deliveryFee, cur) : "Free"}
              />
            ) : null}
            {quote.tax ? (
              <Row label={quote.taxLabel || "Tax"} value={money(quote.tax, cur)} />
            ) : null}
            <div className="mt-2 flex items-center justify-between border-t border-[rgba(11,31,51,0.1)] pt-3">
              <span className="font-heading text-[18px] font-bold">Total</span>
              <span className="money text-[20px] font-bold">{money(quote.total, cur)}</span>
            </div>
            {quote.belowMinimum > 0 ? (
              <Alert tone="info">
                The minimum order is {money(quote.minOrder, cur)}. Add{" "}
                {money(quote.belowMinimum, cur)} more.
              </Alert>
            ) : null}
          </>
        ) : (
          <p className="text-[14px] text-slate">{quoteErr || "Working out the total…"}</p>
        )}
      </section>

      {formErr ? <Alert tone="error">{formErr}</Alert> : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button
          size="lg"
          block
          disabled={blocked}
          loading={paying === "mobile_money"}
          onClick={() => payWith("mobile_money")}
        >
          Pay with mobile money
        </Button>
        <Button
          size="lg"
          block
          variant="dark"
          disabled={blocked}
          loading={paying === "card"}
          onClick={() => payWith("card")}
        >
          Pay with card
        </Button>
      </div>
      <p className="text-center text-[13px] text-slate">
        You pay now; the kitchen starts once payment goes through.
      </p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-[15px]">
      <span className="text-slate">{label}</span>
      <span className="money">{value}</span>
    </div>
  );
}
