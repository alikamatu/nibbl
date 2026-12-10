"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useGuest } from "@/components/guest/GuestFrame";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Field,
  Input,
  LinkButton,
  Sheet,
  Skeleton,
  Stepper,
  Textarea,
  useToast,
} from "@/components/ui";
import { IconCheck, IconExternal, IconReceipt, IconStar } from "@/components/ui/icons";
import { api, loadGuest, saveGuest } from "@/lib/api";
import { money } from "@/lib/format";

type OrderView = {
  order: {
    id: string;
    status: string;
    paymentStatus: string;
    subtotal: number;
    discount: number;
    couponLabel?: string;
    serviceCharge: number;
    tax: number;
    total: number;
    lines: {
      id: string;
      name: string;
      qty: number;
      lineTotal: number;
      modifiers: { name: string }[];
    }[];
    splits: { id: string; label: string; amount: number; status: string }[];
  };
  receipt?: { number: string; couponCode?: string; couponOffer?: string; total: number } | null;
};

export default function OrderPage() {
  const { token, id } = useParams<{ token: string; id: string }>();
  const { data } = useGuest();
  const toast = useToast();
  const [view, setView] = useState<OrderView | null>(null);
  const [err, setErr] = useState("");
  const [people, setPeople] = useState(2);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(true);
  const [code, setCode] = useState("");
  const [claimed, setClaimed] = useState("");
  const [stars, setStars] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [confirmCounterOpen, setConfirmCounterOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; googleReviewUrl?: string } | null>(
    null
  );

  async function load() {
    const v = await api<OrderView>(`/api/t/${token}/orders/${id}`);
    setView(v);
  }
  useEffect(() => {
    void load().catch((e) => setErr(e.message));
    const t = setInterval(() => {
      void load().catch(() => {
        /* keep current view on transient poll error */
      });
    }, 5000);
    return () => clearInterval(t);
    // Reload only when the order changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function pay(method: string, splitId = "") {
    setErr("");
    setBusy(splitId || (method === "pay_later" ? "later" : "pay"));
    try {
      const res = await api<{ authorizationUrl?: string; order: { paymentStatus: string } }>(
        `/api/t/${token}/orders/${id}/pay`,
        {
          method: "POST",
          body: JSON.stringify({ method, channel: "card", splitId }),
        }
      );
      if (res.authorizationUrl) {
        const url = new URL(res.authorizationUrl);
        url.searchParams.set("token", token);
        url.searchParams.set("order", id);
        window.location.href = url.toString();
        return;
      }
      await load();
      setConfirmCounterOpen(false);
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "Your payment didn't go through. Try another way to pay, or pay later."
      );
      setConfirmCounterOpen(false);
    } finally {
      setBusy("");
    }
  }

  async function split() {
    setBusy("split");
    setErr("");
    try {
      await api(`/api/t/${token}/orders/${id}/split`, {
        method: "POST",
        body: JSON.stringify({ people }),
      });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy("");
    }
  }

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!phone.trim() && !email.trim()) {
      setErr("Add a phone number or email to claim your coupon.");
      return;
    }
    setBusy("claim");
    try {
      if (!code) {
        const sent = await api<{ devCode?: string }>(`/api/t/${token}/otp`, {
          method: "POST",
          body: JSON.stringify({ phone, email }),
        });
        if (sent.devCode) setCode(sent.devCode);
        return;
      }
      const res = await api<{ token: string; guest?: { name: string } }>(
        `/api/t/${token}/otp/verify`,
        {
          method: "POST",
          body: JSON.stringify({ phone, email, code, name, consent, orderId: id }),
        }
      );
      saveGuest(token, res.token, res.guest?.name || name);
      setClaimed("You're in. Your coupon is saved for your next visit.");
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "That code doesn't match. Check it and try again, or ask for a new one."
      );
    } finally {
      setBusy("");
    }
  }

  async function rate() {
    setBusy("rate");
    try {
      const res = await api<{ message: string; googleReviewUrl?: string }>(
        `/api/t/${token}/feedback`,
        { method: "POST", body: JSON.stringify({ orderId: id, rating: stars, comment: note }) }
      );
      setFeedback(res);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy("");
    }
  }

  if (!view)
    return err ? (
      <div className="pt-4">
        <Alert tone="error" title="Your order didn't open">
          {err}
        </Alert>
      </div>
    ) : (
      <div className="grid gap-3 pt-2" role="status" aria-label="Opening your order">
        <Skeleton className="h-10 w-4/5" />
        <Skeleton className="h-[260px] rounded-[24px]" />
        <Skeleton className="h-14 rounded-full" />
      </div>
    );
  const cur = data?.restaurant.currency;
  const o = view.order;
  const awaiting = o.status === "awaiting_payment";
  const paid = o.paymentStatus === "paid";
  const later = o.paymentStatus === "pay_later";
  const known = !!loadGuest(token)?.token || !!data?.guest;
  return (
    <div>
      {paid ? (
        <span className="u-check-badge mb-5" aria-hidden="true">
          <IconCheck size={30} strokeWidth={2.4} />
        </span>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <p className="label text-scan">
          {paid
            ? "Payment confirmed"
            : later
              ? "Pay at the counter"
              : awaiting
                ? "Not confirmed yet"
                : "Order confirmed"}
        </p>
        <Badge
          tone={
            o.status === "ready"
              ? "lime"
              : o.status === "preparing" || awaiting
                ? "amber"
                : o.status === "served"
                  ? "green"
                  : "blue"
          }
        >
          {awaiting
            ? "Awaiting payment"
            : o.status === "new"
              ? "Order confirmed"
              : o.status === "preparing"
                ? "Preparing"
                : o.status === "ready"
                  ? "Ready to serve"
                  : o.status === "served"
                    ? "Served"
                    : o.status}
        </Badge>
      </div>
      <h1 className="guest-title mt-2">
        {paid
          ? `Payment confirmed — your order is with ${data?.restaurant.name || "the kitchen"}.`
          : later
            ? "Order confirmed — pay at the counter when you're ready."
            : awaiting
              ? "Confirm payment to send your order."
              : "Pay now, or pay at the counter."}
      </h1>
      {awaiting ? (
        <Alert tone="warning" className="mt-4">
          Your order hasn&apos;t been confirmed yet. Confirm payment below to pay now, or choose Pay
          at the counter to confirm your order right away.
        </Alert>
      ) : null}

      <section className="u-surface mt-6 p-5">
        <ul className="grid gap-2.5">
          {o.lines.map((l) => (
            <li key={l.id} className="flex justify-between gap-3 text-[15px] leading-[22px]">
              <span className="flex min-w-0 gap-2">
                <span className="w-6 shrink-0 font-mono text-[13px] leading-[22px] text-slate">
                  {l.qty}×
                </span>
                <span className="min-w-0">{l.name}</span>
              </span>
              <span className="money shrink-0 text-sm">{money(l.lineTotal, cur)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 grid gap-1.5 pt-4 text-[14px] text-slate shadow-[inset_0_1px_0_rgba(11,31,51,0.08)]">
          <Row k="Subtotal" v={money(o.subtotal, cur)} />
          {o.discount > 0 && (
            <Row k={o.couponLabel || "Coupon"} v={`−${money(o.discount, cur)}`} blue />
          )}
          <Row k="Service charge" v={money(o.serviceCharge, cur)} />
          <Row k="Tax" v={money(o.tax, cur)} />
        </div>
        <div className="guest-total mt-3">
          <span>Total</span>
          <span className="money">{money(o.total, cur)}</span>
        </div>
      </section>

      {err ? (
        <Alert tone="error" className="mt-4">
          {err}
        </Alert>
      ) : null}

      {!paid && !later && (
        <div className="mt-6 grid gap-3">
          <Button size="lg" block loading={busy === "pay"} onClick={() => pay("paystack")}>
            Continue to payment · {money(o.total, cur)}
          </Button>
          <Button
            size="lg"
            variant="soft"
            block
            disabled={!!busy}
            onClick={() => {
              setErr("");
              setConfirmCounterOpen(true);
            }}
          >
            Pay at the counter
          </Button>

          <Sheet
            open={confirmCounterOpen}
            onClose={() => {
              if (!busy) setConfirmCounterOpen(false);
            }}
            title="Confirm your order"
            description="Your order will be confirmed and sent to the kitchen now. You'll pay at the counter."
            variant="sheet"
          >
            <div className="grid gap-4 pb-2">
              <div className="flex items-center justify-between border-y border-[var(--guest-line,rgba(11,31,51,0.08))] py-3 text-[15px] font-semibold">
                <span>Pay at the counter</span>
                <span className="money font-heading text-[18px] font-bold">
                  {money(o.total, cur)}
                </span>
              </div>
              <div className="grid gap-2">
                <Button
                  size="lg"
                  block
                  loading={busy === "later"}
                  loadingText="Confirming order…"
                  onClick={() => pay("pay_later")}
                >
                  Confirm order
                </Button>
                <Button
                  size="lg"
                  variant="soft"
                  block
                  disabled={busy === "later"}
                  onClick={() => setConfirmCounterOpen(false)}
                >
                  Go back
                </Button>
              </div>
            </div>
          </Sheet>

          <section id="split" className="u-surface mt-3 p-5">
            <h2 className="text-[17px] font-semibold">Split the bill</h2>
            <p className="mt-1 text-[14px] text-slate">
              Each person pays their share on their phone.
            </p>
            <div className="mt-4 flex items-center gap-3">
              <Stepper
                label="People splitting the bill"
                value={people}
                min={2}
                max={12}
                onChange={setPeople}
              />
              <Button variant="dark" className="flex-1" loading={busy === "split"} onClick={split}>
                Split {people} ways
              </Button>
            </div>
            {o.splits?.length > 0 ? (
              <ul className="dash-list mt-4">
                {o.splits.map((sp) => (
                  <li key={sp.id} className="flex items-center gap-3 py-3">
                    <span className="min-w-0 flex-1 truncate font-medium">{sp.label}</span>
                    <span className="money text-sm">{money(sp.amount, cur)}</span>
                    {sp.status === "paid" ? (
                      <Badge tone="green" dot>
                        Paid
                      </Badge>
                    ) : (
                      <Button
                        size="sm"
                        loading={busy === sp.id}
                        onClick={() => pay("paystack", sp.id)}
                      >
                        Pay
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      )}

      {view.receipt && (
        <LinkButton
          href={`/r/${view.receipt.number}`}
          variant="dark"
          size="lg"
          block
          className="mt-6"
          leading={<IconReceipt size={18} />}
        >
          Receipt {view.receipt.number}
        </LinkButton>
      )}

      {paid && view.receipt?.couponCode && !known && !claimed && (
        <form
          onSubmit={claim}
          className="guest-accent-card mt-8 overflow-hidden rounded-[28px] p-6"
          noValidate
        >
          <div className="guest-accent-btn grid h-16 w-16 place-items-center rounded-[22px] font-heading text-lg font-bold">
            −{data?.restaurant.welcomePercent || 15}%
          </div>
          <h2 className="mt-5 font-heading text-[28px] font-bold leading-[1.05] tracking-tight">
            A little something for next time.
          </h2>
          <p className="guest-accent-muted mt-2 text-[15px] leading-[23px]">
            Add your phone number or email to claim it. No password needed.
          </p>
          <div className="mt-5 grid gap-4 [&_.u-hint]:text-[var(--brand-accent-muted)] [&_.u-label-opt]:text-[var(--brand-accent-muted)] [&_.u-label]:text-[var(--brand-accent-fg)]">
            <Field label="Phone or email">
              <Input
                value={phone || email}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v.includes("@")) {
                    setEmail(v);
                    setPhone("");
                  } else {
                    setPhone(v);
                    setEmail("");
                  }
                }}
                autoComplete="tel"
                inputMode={email ? "email" : "tel"}
                placeholder="024 000 0000"
              />
            </Field>
            <Field label="Your name" optional>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="given-name"
                maxLength={40}
              />
            </Field>
            {code ? (
              <Field label="The code we sent" hint="Check your messages.">
                <Input
                  className="font-mono tracking-[0.3em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                />
              </Field>
            ) : null}
            <Checkbox
              className="[&_.u-choice-text]:text-[var(--brand-accent-fg)]"
              checked={consent}
              onChange={setConsent}
              label={`Yes, ${data?.restaurant.name || "the restaurant"} can send me offers and updates. Unsubscribe any time.`}
            />
          </div>
          <Button
            type="submit"
            size="lg"
            block
            className="guest-accent-btn mt-6"
            loading={busy === "claim"}
          >
            {code ? "Claim my coupon" : "Send my code"}
          </Button>
          <button
            type="button"
            className="guest-accent-muted mt-3 h-11 w-full rounded-full text-[14px] transition-opacity hover:opacity-100"
            onClick={() => setClaimed("No problem. Enjoy the rest of your day.")}
          >
            No thanks, maybe next time
          </button>
        </form>
      )}
      {claimed ? (
        <Alert tone="success" className="mt-6">
          {claimed}
        </Alert>
      ) : null}

      {(paid || later) && !feedback && (
        <section className="mt-10">
          <h2 className="font-heading text-[26px] font-bold leading-tight tracking-tight">
            How was everything today?
          </h2>
          <div role="radiogroup" aria-label="Your rating, 1 to 5" className="guest-stars mt-4">
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className="guest-star" data-on={n <= stars || undefined}>
                <input
                  type="radio"
                  name="rating"
                  className="u-sr"
                  value={n}
                  checked={stars === n}
                  onChange={() => setStars(n)}
                  aria-label={`${n} out of 5`}
                />
                <IconStar size={26} />
              </label>
            ))}
          </div>
          <div className="mt-4">
            <Field label="A note, if you like" optional srLabel>
              <Textarea
                placeholder="A note, if you like"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
                height={104}
              />
            </Field>
          </div>
          <Button
            variant="dark"
            size="lg"
            block
            className="mt-4"
            disabled={!stars}
            loading={busy === "rate"}
            onClick={rate}
          >
            Send
          </Button>
        </section>
      )}
      {feedback && (
        <div className="mt-8 grid gap-3">
          <Alert tone="success">{feedback.message}</Alert>
          {feedback.googleReviewUrl && (
            <a
              className="u-btn u-btn-white u-btn-lg u-btn-block"
              href={feedback.googleReviewUrl}
              target="_blank"
              rel="noreferrer"
            >
              <span>Share a Google review</span>
              <IconExternal size={18} />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ k, v, blue }: { k: string; v: string; blue?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${blue ? "font-semibold text-scan" : ""}`}>
      <span className="min-w-0">{k}</span>
      <span className="shrink-0 font-mono">{v}</span>
    </div>
  );
}
