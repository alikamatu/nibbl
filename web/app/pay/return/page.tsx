"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Button, LinkButton } from "@/components/ui";
import { IconCheck, IconReceipt } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

type VerifyRes = {
  status: string;
  orderId?: string;
  orderStatus?: string;
  paymentStatus?: string;
  tableToken?: string;
  tableLabel?: string;
  restaurantName?: string;
  currency?: string;
  amount?: number;
  channel?: string;
  reference?: string;
  receiptNumber?: string;
  /** What the receipt's public link carries (an unguessable token). */
  receiptRef?: string;
  gatewayMessage?: string;
};

function PayReturn() {
  const q = useSearchParams();
  const router = useRouter();
  const reference = (q.get("reference") || q.get("trxref") || "").trim();
  const fallbackToken = (q.get("token") || "").trim();
  const fallbackOrder = (q.get("order") || "").trim();

  const [res, setRes] = useState<VerifyRes | null>(null);
  const [err, setErr] = useState("");
  const [checking, setChecking] = useState(Boolean(reference));
  const [attempts, setAttempts] = useState(0);
  const redirectedRef = useRef(false);

  const checkOnce = useCallback(async () => {
    if (!reference) return null;
    try {
      const data = await api<VerifyRes>(
        `/api/payments/verify?reference=${encodeURIComponent(reference)}`
      );
      setRes(data);
      setErr("");
      return data;
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "We couldn't check your payment just now. Tap Check again below."
      );
      return null;
    }
  }, [reference]);

  useEffect(() => {
    if (!reference) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = async (attempt: number) => {
      if (cancelled) return;
      setChecking(true);
      setAttempts(attempt);
      const data = await checkOnce();
      if (cancelled) return;
      if (data?.status === "success" || data?.status === "failed") {
        setChecking(false);
        return;
      }
      if (attempt < 10) {
        timer = setTimeout(() => void run(attempt + 1), 2500);
      } else {
        setChecking(false);
      }
    };

    void run(1);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reference, checkOnce]);

  const tableToken = res?.tableToken || fallbackToken;
  const orderId = res?.orderId || fallbackOrder;
  const orderHref = tableToken && orderId ? `/t/${tableToken}/order/${orderId}` : "/";

  // Automatically bring the guest back to their confirmed order shortly after success.
  useEffect(() => {
    if (res?.status !== "success" || !tableToken || !orderId || redirectedRef.current) return;
    redirectedRef.current = true;
    const t = setTimeout(() => {
      router.replace(orderHref);
    }, 1500);
    return () => clearTimeout(t);
  }, [res?.status, tableToken, orderId, orderHref, router]);

  if (!reference) {
    return (
      <PlainPage>
        <p className="label text-scan">Payment return</p>
        <h1 className="mt-3 font-heading text-[clamp(28px,7vw,40px)] font-bold leading-[1.08] tracking-[-0.035em]">
          Missing payment reference
        </h1>
        <Alert tone="warning" className="mt-5">
          This return link doesn&apos;t include a payment reference. Go back to your table&apos;s
          order to check status or try again.
        </Alert>
        <LinkButton href={orderHref} size="lg" variant="dark" block className="mt-6">
          Back to Nibbl
        </LinkButton>
      </PlainPage>
    );
  }

  const succeeded = res?.status === "success";
  const failed = res?.status === "failed";
  const amountText =
    typeof res?.amount === "number" ? money(res.amount, res.currency || "GHS") : "";

  return (
    <PlainPage>
      {succeeded ? (
        <span className="u-check-badge mb-5" aria-hidden="true">
          <IconCheck size={30} strokeWidth={2.4} />
        </span>
      ) : null}

      <p className="label text-scan">
        {succeeded ? "Payment confirmed" : failed ? "Payment not completed" : "Confirming payment"}
      </p>

      <h1 className="mt-2 font-heading text-[clamp(28px,7vw,40px)] font-bold leading-[1.08] tracking-[-0.035em]">
        {succeeded
          ? "Your order is confirmed and in the kitchen."
          : failed
            ? "Your payment didn't go through."
            : "Checking your payment with Paystack…"}
      </h1>

      <p className="mt-3 text-[15px] leading-6 text-slate">
        {succeeded
          ? `Taking you back to your live order${res?.restaurantName ? ` at ${res.restaurantName}` : ""} now.`
          : failed
            ? "Your order hasn't been sent to the kitchen yet. You can retry with Card or Mobile Money, or pay at the counter."
            : "If you paid with Mobile Money, approve the prompt on your phone — we'll confirm your order automatically."}
      </p>

      {res && (amountText || res.tableLabel || res.reference) ? (
        <section className="u-surface mt-5 grid gap-2 p-5 text-[14px]">
          {res.restaurantName || res.tableLabel ? (
            <div className="flex justify-between gap-3">
              <span className="text-slate">Table</span>
              <span className="font-semibold">
                {[res.restaurantName, res.tableLabel].filter(Boolean).join(" · ")}
              </span>
            </div>
          ) : null}
          {amountText ? (
            <div className="flex justify-between gap-3">
              <span className="text-slate">Amount</span>
              <span className="money font-semibold">{amountText}</span>
            </div>
          ) : null}
          {res.channel ? (
            <div className="flex justify-between gap-3">
              <span className="text-slate">Method</span>
              <span className="font-medium capitalize">{res.channel.replace("_", " ")}</span>
            </div>
          ) : null}
          <div className="flex justify-between gap-3">
            <span className="text-slate">Reference</span>
            <span className="font-mono text-[12.5px] text-slate">{reference}</span>
          </div>
        </section>
      ) : null}

      {failed && res?.gatewayMessage ? (
        <Alert tone="error" className="mt-4">
          {res.gatewayMessage}
        </Alert>
      ) : null}

      {err ? (
        <Alert tone="error" className="mt-4">
          {err}
        </Alert>
      ) : null}

      {!succeeded && !failed && checking ? (
        <div className="mt-6 flex items-center gap-3 rounded-[20px] bg-[rgba(46,91,255,0.06)] px-4 py-3.5 text-[14px] text-midnight">
          <span className="u-spinner text-scan" aria-hidden="true" />
          <span>
            {attempts > 2
              ? "Still waiting for payment confirmation from Paystack…"
              : "Verifying transaction…"}
          </span>
        </div>
      ) : null}

      <div className="mt-6 grid gap-2.5">
        {succeeded ? (
          <>
            <LinkButton href={orderHref} size="lg" block>
              View my order
            </LinkButton>
            {res?.receiptNumber ? (
              <LinkButton
                href={`/r/${res.receiptRef || res.receiptNumber}`}
                size="lg"
                variant="dark"
                block
                leading={<IconReceipt size={18} />}
              >
                Open receipt {res.receiptNumber}
              </LinkButton>
            ) : null}
          </>
        ) : failed ? (
          <LinkButton href={orderHref} size="lg" block>
            Try paying again
          </LinkButton>
        ) : (
          <>
            <Button
              size="lg"
              block
              loading={checking}
              loadingText="Checking…"
              onClick={async () => {
                setChecking(true);
                await checkOnce();
                setChecking(false);
              }}
            >
              Check payment status
            </Button>
            {tableToken && orderId ? (
              <LinkButton href={orderHref} size="lg" variant="soft" block>
                Back to order
              </LinkButton>
            ) : null}
          </>
        )}
      </div>
    </PlainPage>
  );
}

export default function Page() {
  return (
    <Suspense>
      <PayReturn />
    </Suspense>
  );
}
