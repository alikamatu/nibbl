"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { FeedbackCard } from "@/components/guest/FeedbackCard";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Skeleton } from "@/components/ui";
import { IconDownload, IconPrinter } from "@/components/ui/icons";
import { api } from "@/lib/api";
import type { FeedbackSubmitResponse, SavedFeedback } from "@/lib/feedback";
import { API, money, when } from "@/lib/format";
import { loadKitchenPrefs } from "@/lib/kitchenPrefs";
import { cleanHost } from "@/lib/profile";
import { printGuestReceipt } from "@/lib/thermalPrint";
import "@/components/guest/guest.css";

type Receipt = {
  number: string;
  restaurantName: string;
  branchName?: string;
  address: string;
  phone?: string;
  contactEmail?: string;
  website?: string;
  logoUrl?: string;
  tableLabel: string;
  createdAt: string;
  guestName: string;
  lines: {
    id: string;
    name: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
    modifiers: { name: string; price: number }[];
  }[];
  subtotal: number;
  discount: number;
  couponLabel?: string;
  serviceCharge: number;
  serviceBps: number;
  tax: number;
  taxLabel: string;
  tip?: number;
  deliveryFee?: number;
  refundedAmount?: number;
  total: number;
  paymentMethod: string;
  currency?: string;
  couponCode?: string;
  couponOffer?: string;
  couponTerms?: string;
};

export default function ReceiptPage() {
  const { number } = useParams<{ number: string }>();
  const [rec, setRec] = useState<Receipt | null>(null);
  const [existingFeedback, setExistingFeedback] = useState<SavedFeedback | null>(null);
  const [googleUrl, setGoogleUrl] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    api<Receipt>(`/api/r/${number}`)
      .then(setRec)
      .catch((e) => setErr(e.message));
    api<{ feedback?: SavedFeedback | null; googleReviewUrl?: string }>(`/api/r/${number}/feedback`)
      .then((res) => {
        if (res.feedback) setExistingFeedback(res.feedback);
        if (res.googleReviewUrl) setGoogleUrl(res.googleReviewUrl);
      })
      .catch(() => {});
  }, [number]);
  if (err)
    return (
      <PlainPage tone="mist">
        <Alert tone="error" title="That receipt didn't open">
          {err}
        </Alert>
      </PlainPage>
    );
  if (!rec)
    return (
      <PlainPage tone="mist">
        <Skeleton className="h-[560px] rounded-[28px]" />
      </PlainPage>
    );
  const pay =
    rec.paymentMethod === "counter"
      ? "Paid at the counter"
      : rec.paymentMethod === "mobile_money"
        ? "Paid with mobile money"
        : "Paid at table";
  const ccy = rec.currency || "GHS";
  const contacts = [rec.phone, rec.contactEmail, cleanHost(rec.website)].filter(Boolean);
  return (
    <PlainPage tone="mist">
      <article className="rounded-[28px] bg-white px-5 py-8 shadow-[0_1px_2px_rgba(11,31,51,0.04),0_30px_80px_-40px_rgba(11,31,51,0.35)] sm:px-8">
        {rec.logoUrl ? (
          <img
            src={rec.logoUrl}
            alt={`${rec.restaurantName} logo`}
            className="mx-auto mb-3 h-14 w-14 rounded-[16px] object-cover shadow-[var(--ui-shadow-1)]"
          />
        ) : null}
        <h1 className="text-center font-heading text-[28px] font-bold leading-tight tracking-tight">
          {rec.restaurantName}
        </h1>
        {rec.branchName && rec.branchName.toLowerCase() !== rec.restaurantName.toLowerCase() ? (
          <p className="mt-0.5 text-center font-mono text-xs font-semibold uppercase tracking-wider text-scan">
            {rec.branchName}
          </p>
        ) : null}
        {rec.address ? <p className="mt-1 text-center text-sm text-slate">{rec.address}</p> : null}
        {contacts.length > 0 ? (
          <p className="mt-0.5 text-center text-xs text-slate">{contacts.join(" · ")}</p>
        ) : null}
        <hr className="my-4 border-dashed border-mist" />
        <div className="flex justify-between font-mono text-xs text-slate">
          <span>Receipt {rec.number}</span>
          <span>{rec.tableLabel}</span>
        </div>
        <div className="flex justify-between font-mono text-xs text-slate">
          <span>{when(rec.createdAt)}</span>
        </div>
        <hr className="my-4 border-dashed border-mist" />
        {rec.lines.map((l) => (
          <div key={l.id} className="mt-2">
            <div className="flex justify-between gap-3 text-sm">
              <span className="min-w-0 font-mono">
                {l.qty} × {l.name}
              </span>
              <span className="money">{money(l.unitPrice * l.qty, ccy)}</span>
            </div>
            {l.modifiers?.map((m) => (
              <div key={m.name} className="flex justify-between pl-4 text-xs text-slate">
                <span className="font-mono">+ {m.name}</span>
                <span className="money">{money(m.price * l.qty, ccy)}</span>
              </div>
            ))}
          </div>
        ))}
        <hr className="my-4 border-dashed border-mist" />
        <Line k="Subtotal" v={money(rec.subtotal, ccy)} />
        {rec.discount > 0 && (
          <Line k={rec.couponLabel || "Coupon"} v={`−${money(rec.discount, ccy)}`} blue />
        )}
        {rec.serviceCharge > 0 || !rec.deliveryFee ? (
          <Line
            k={`Service charge ${Math.round((rec.serviceBps || 0) / 100)}%`}
            v={money(rec.serviceCharge, ccy)}
          />
        ) : null}
        {rec.deliveryFee && rec.deliveryFee > 0 ? (
          <Line k="Delivery" v={money(rec.deliveryFee, ccy)} />
        ) : null}
        <Line k={rec.taxLabel || "Tax"} v={money(rec.tax, ccy)} />
        {rec.tip && rec.tip > 0 ? <Line k="Tip" v={money(rec.tip, ccy)} /> : null}
        <div className="mt-3 flex justify-between gap-3 border-t-2 border-midnight pt-3 font-heading text-2xl font-bold">
          <span>Total</span>
          <span className="money">{money(rec.total, ccy)}</span>
        </div>
        <p className="mt-1 text-sm text-slate">{pay}</p>
        {rec.refundedAmount && rec.refundedAmount > 0 ? (
          <p className="mt-1 text-sm font-semibold text-alert">
            {rec.refundedAmount >= rec.total
              ? "Refunded in full"
              : `${money(rec.refundedAmount, ccy)} refunded`}
          </p>
        ) : null}
        {rec.couponCode && (
          <div className="mt-6 rounded-[20px] bg-lime p-5 text-midnight">
            <div>
              <p className="font-heading text-xl font-bold">
                Thanks{rec.guestName ? `, ${rec.guestName}` : ""}.
              </p>
              <p className="text-sm">
                Your next-visit coupon is below. Show it on your next visit.
              </p>
              <p className="mt-1 font-mono text-sm font-bold">{rec.couponCode}</p>
              <p className="text-xs">
                {rec.couponOffer} · {rec.couponTerms}
              </p>
            </div>
          </div>
        )}
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <a
            className="u-btn u-btn-primary u-btn-lg u-btn-block"
            href={`${API}/api/r/${encodeURIComponent(number)}/pdf`}
          >
            <IconDownload size={18} />
            <span>Download PDF</span>
          </a>
          <button
            type="button"
            className="u-btn u-btn-soft u-btn-lg u-btn-block"
            onClick={() => printGuestReceipt(rec, { paperWidth: loadKitchenPrefs().paperWidth })}
          >
            <IconPrinter size={18} />
            <span>Print 80mm receipt</span>
          </button>
        </div>
      </article>
      {rec.couponCode && (
        <a
          href={`/c/${rec.couponCode}`}
          className="mt-4 block rounded-[28px] bg-scan p-6 text-white transition-transform duration-500 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985]"
        >
          <p className="text-sm text-white/80">A little something for next time</p>
          <p className="mt-1 font-heading text-5xl font-bold tracking-tight">{rec.couponOffer}</p>
          <p>your next visit to {rec.restaurantName}</p>
          <p className="mt-4 font-mono">{rec.couponCode}</p>
          <p className="mt-2 text-sm text-white/90">{rec.couponTerms}</p>
        </a>
      )}
      <FeedbackCard
        className="mt-4"
        restaurantName={rec.restaurantName}
        initialFeedback={existingFeedback}
        googleReviewUrl={googleUrl}
        onSubmit={(payload) =>
          api<FeedbackSubmitResponse>(`/api/r/${number}/feedback`, {
            method: "POST",
            body: JSON.stringify({
              rating: payload.rating,
              tags: payload.tags,
              comment: payload.comment,
              guestName: rec.guestName || "",
            }),
          })
        }
      />
    </PlainPage>
  );
}

function Line({ k, v, blue }: { k: string; v: string; blue?: boolean }) {
  return (
    <div className={`mt-1 flex justify-between gap-3 text-sm ${blue ? "font-bold text-scan" : ""}`}>
      <span className="min-w-0 font-mono">{k}</span>
      <span className="money shrink-0">{v}</span>
    </div>
  );
}
