"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Button, RadioGroup } from "@/components/ui";
import { api } from "@/lib/api";

function MockPay() {
  const q = useSearchParams();
  const reference = q.get("reference") || "";
  const token = q.get("token") || "";
  const order = q.get("order") || "";
  const [channel, setChannel] = useState<"card" | "mobile_money">("card");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    setErr("");
    try {
      const res = await api<{ order: { id: string } }>("/api/payments/mock/complete", {
        method: "POST",
        body: JSON.stringify({ reference, channel }),
      });
      const id = order || res.order.id;
      window.location.href = token ? `/t/${token}/order/${id}` : "/";
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "Your payment didn't go through. Try another way to pay, or pay later."
      );
      setBusy(false);
    }
  }

  return (
    <PlainPage>
      <p className="label text-scan">Sample payment</p>
      <h1 className="mt-3 font-heading text-[clamp(32px,8vw,44px)] font-bold leading-[1.04] tracking-[-0.045em]">
        Card or mobile money
      </h1>
      <Alert tone="info" className="mt-5">
        This is a sample payment page for testing. No money moves.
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
      <Button
        size="lg"
        block
        className="mt-6"
        disabled={!reference}
        loading={busy}
        loadingText="Confirming…"
        onClick={confirm}
      >
        Confirm payment
      </Button>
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
