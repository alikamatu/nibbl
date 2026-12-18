"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { OrderTracker, type TrackedOnlineOrder } from "@/components/store/OrderTracker";
import { Alert, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";

function Track() {
  const { slug, id } = useParams<{ slug: string; id: string }>();
  const q = useSearchParams();
  const key = q.get("key") || "";
  const reference = q.get("reference") || "";
  const [t, setT] = useState<TrackedOnlineOrder | null>(null);
  const [err, setErr] = useState("");
  const [paying, setPaying] = useState("");

  const load = useCallback(async () => {
    try {
      setT(
        await api<TrackedOnlineOrder>(`/api/s/${slug}/orders/${id}?key=${encodeURIComponent(key)}`)
      );
      setErr("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "We couldn't load your order.");
    }
  }, [slug, id, key]);

  useEffect(() => {
    (async () => {
      // Back from Paystack: confirm the payment before showing the order.
      if (reference) {
        await api(`/api/payments/verify?reference=${encodeURIComponent(reference)}`).catch(
          () => undefined
        );
      }
      await load();
    })();
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
  }, [load, reference]);

  async function pay(channel: "card" | "mobile_money") {
    setPaying(channel);
    try {
      const res = await api<{ authorizationUrl?: string }>(`/api/s/${slug}/orders/${id}/pay`, {
        method: "POST",
        body: JSON.stringify({ key, channel }),
      });
      if (res.authorizationUrl) window.location.assign(res.authorizationUrl);
      else await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Payment didn't start. Try again.");
    } finally {
      setPaying("");
    }
  }

  if (err && !t)
    return (
      <div className="mt-6 grid gap-3">
        <Alert tone="error">{err}</Alert>
        <Link href={`/order/${slug}/track`} className="u-btn u-btn-primary u-btn-lg">
          Track with your phone number
        </Link>
      </div>
    );
  if (!t) {
    return (
      <div className="grid gap-3 pt-4" role="status" aria-label="Loading your order">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-40 rounded-[24px]" />
      </div>
    );
  }

  return (
    <div className="pb-8 pt-2">
      <OrderTracker tracked={t} slug={slug} paying={paying} onPay={pay} />
    </div>
  );
}

export default function TrackPage() {
  return (
    <Suspense fallback={null}>
      <Track />
    </Suspense>
  );
}
