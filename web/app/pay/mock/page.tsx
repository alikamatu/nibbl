"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Button, LinkButton, RadioGroup } from "@/components/ui";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

type OrderSummary = {
  order: {
    id: string;
    number?: string;
    tableLabel?: string;
    total: number;
    subtotal: number;
    discount: number;
    serviceCharge: number;
    tax: number;
    lines: { id: string; name: string; qty: number; lineTotal: number }[];
  };
};

type MenuMeta = {
  restaurant: { name: string; currency?: string };
  table: { label: string };
};

function MockPay() {
  const q = useSearchParams();
  const reference = q.get("reference") || "";
  const token = q.get("token") || "";
  const orderId = q.get("order") || "";
  // Online orders aren't tied to a table: they return to their tracking page.
  const rawNext = q.get("next") || "";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "";
  const initialChannel = q.get("channel") === "mobile_money" ? "mobile_money" : "card";
  const [channel, setChannel] = useState<"card" | "mobile_money">(initialChannel);
  const [summary, setSummary] = useState<OrderSummary["order"] | null>(null);
  const [meta, setMeta] = useState<MenuMeta | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token || !orderId) return;
    api<OrderSummary>(`/api/t/${token}/orders/${orderId}`)
      .then((res) => setSummary(res.order))
      .catch(() => {
        /* non-blocking */
      });
    api<MenuMeta>(`/api/t/${token}`)
      .then(setMeta)
      .catch(() => {
        /* non-blocking */
      });
  }, [token, orderId]);

  async function confirm() {
    setBusy(true);
    setErr("");
    try {
      const res = await api<{ order: { id: string } }>("/api/payments/mock/complete", {
        method: "POST",
        body: JSON.stringify({ reference, channel }),
      });
      const id = orderId || res.order.id;
      window.location.href = next || (token ? `/t/${token}/order/${id}` : "/");
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "Your payment didn't go through. Try another way to pay, or pay at the counter."
      );
      setBusy(false);
    }
  }

  const currency = meta?.restaurant.currency || "GHS";
  const amountLabel = summary ? money(summary.total, currency) : "";

  return (
    <PlainPage>
      <p className="label text-scan">Confirm payment</p>
      <h1 className="mt-3 font-heading text-[clamp(30px,7.5vw,42px)] font-bold leading-[1.06] tracking-[-0.04em]">
        Confirm payment to send your order
      </h1>
      <p className="mt-3 text-[15px] leading-6 text-slate">
        Your order isn&apos;t confirmed until payment goes through. Once paid, it goes straight to
        the kitchen.
      </p>

      {summary ? (
        <section className="u-surface mt-5 grid gap-3 p-5">
          <div className="flex items-center justify-between gap-2 text-[13px] text-slate">
            <span>
              {[meta?.restaurant.name, summary.tableLabel || meta?.table.label]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {summary.number ? <span className="font-mono">{summary.number}</span> : null}
          </div>
          <ul className="grid gap-1.5 border-t border-[rgba(11,31,51,0.08)] pt-3">
            {summary.lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-3 text-[14px]">
                <span className="min-w-0 truncate">
                  <span className="mr-1.5 font-mono text-[12px] text-slate">{l.qty}×</span>
                  {l.name}
                </span>
                <span className="money shrink-0">{money(l.lineTotal, currency)}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t border-[rgba(11,31,51,0.08)] pt-3 font-semibold">
            <span>Total due</span>
            <span className="money font-heading text-[20px] font-bold">{amountLabel}</span>
          </div>
        </section>
      ) : null}

      <Alert tone="info" className="mt-5">
        Sample payment screen for testing — no real charge is made.
      </Alert>

      <div className="mt-6">
        <RadioGroup
          legend="Pay with"
          value={channel}
          onChange={setChannel}
          options={[
            { value: "card", label: "Card", description: "Debit or credit card" },
            {
              value: "mobile_money",
              label: "Mobile money",
              description: "From your mobile money wallet",
            },
          ]}
        />
      </div>
      {err ? (
        <Alert tone="error" className="mt-4">
          {err}
        </Alert>
      ) : null}
      {!reference ? (
        <Alert tone="warning" className="mt-4">
          This link is missing its payment reference. Go back to your order and tap Pay again.
        </Alert>
      ) : null}
      <div className="mt-6 grid gap-2.5">
        <Button
          size="lg"
          block
          disabled={!reference}
          loading={busy}
          loadingText="Confirming payment…"
          onClick={confirm}
        >
          {amountLabel ? `Confirm payment · ${amountLabel}` : "Confirm payment"}
        </Button>
        {token && orderId ? (
          <LinkButton href={`/t/${token}/order/${orderId}`} size="lg" variant="soft" block>
            Back to order
          </LinkButton>
        ) : null}
      </div>
    </PlainPage>
  );
}

export default function Page() {
  return (
    <Suspense>
      <MockPay />
    </Suspense>
  );
}
