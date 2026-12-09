"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Mark } from "@/components/home/Visuals";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Badge, Button, Skeleton, useToast } from "@/components/ui";
import { api } from "@/lib/api";

type Data = {
  coupon: { code: string; offer: string; terms: string; status: string };
  restaurant: string;
};

export default function CouponPage() {
  const { code } = useParams<{ code: string }>();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<Data>(`/api/c/${code}`)
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : "We couldn't find that coupon."));
  }, [code]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(data!.coupon.code);
      toast.success("Code copied.");
    } catch {
      toast.info(`Your code is ${data!.coupon.code}.`);
    }
  }
  return (
    <PlainPage width={640}>
      {err ? (
        <Alert tone="error">{err}</Alert>
      ) : !data ? (
        <Skeleton className="h-[360px] rounded-[32px]" />
      ) : (
        <article className="relative overflow-hidden rounded-[32px] bg-scan text-white shadow-[0_40px_100px_-40px_rgba(46,91,255,0.9)] sm:grid sm:grid-cols-[minmax(0,1fr)_220px]">
          <div className="p-7 sm:p-9">
            <div className="flex items-center justify-between gap-3">
              <Mark className="h-9 w-9" dark />
              <Badge tone={data.coupon.status === "redeemed" ? "dark" : "lime"}>
                {data.coupon.status === "redeemed" ? "Used" : "One use"}
              </Badge>
            </div>
            <p className="mt-8 text-[15px] text-white/80">A little something for next time</p>
            <p className="mt-1 font-heading text-[clamp(48px,14vw,72px)] font-bold leading-[0.95] tracking-[-0.05em]">
              {data.coupon.offer}
            </p>
            <p className="mt-3 text-[17px]">your next visit to {data.restaurant}</p>
            <p className="mt-6 text-[14px] leading-[21px] text-white/75">{data.coupon.terms}</p>
          </div>
          <div className="relative grid place-items-center gap-4 p-7 [background:rgba(11,31,51,0.18)] sm:p-6">
            <span
              className="absolute inset-x-6 top-0 border-t-2 border-dashed border-white/40 sm:inset-x-auto sm:inset-y-6 sm:left-0 sm:border-l-2 sm:border-t-0"
              aria-hidden="true"
            />
            <p className="label text-white/70">Show this code</p>
            <p className="break-all text-center font-mono text-[26px] font-bold tracking-[0.12em]">
              {data.coupon.code}
            </p>
            <Button variant="white" size="sm" onClick={copy}>
              Copy code
            </Button>
          </div>
        </article>
      )}
    </PlainPage>
  );
}
