"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Skeleton } from "@/components/ui";
import { IconAlert, IconCheck } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

type Result = {
  genuine: boolean;
  message: string;
  restaurant?: string;
  total?: number;
  currency?: string;
  table?: string;
};

export default function VerifyPage() {
  const { number } = useParams<{ number: string }>();
  const [data, setData] = useState<Result | null>(null);
  useEffect(() => {
    api<Result>(`/api/verify/${number}`)
      .then(setData)
      .catch(() => setData({ genuine: false, message: "We couldn't find that receipt." }));
  }, [number]);
  return (
    <PlainPage>
      {!data ? (
        <div className="grid gap-4" role="status" aria-label="Checking the receipt">
          <Skeleton className="h-[72px] w-[72px] rounded-[26px]" />
          <Skeleton className="h-10 w-4/5" />
        </div>
      ) : (
        <div className="u-surface u-surface-pad grid gap-4" role="status">
          <span
            className={
              data.genuine ? "u-check-badge" : "u-check-badge !bg-[rgba(215,38,61,0.1)] !text-alert"
            }
            aria-hidden="true"
          >
            {data.genuine ? <IconCheck size={30} strokeWidth={2.4} /> : <IconAlert size={30} />}
          </span>
          <p className="label text-slate">Receipt {number}</p>
          <h1 className="font-heading text-[30px] font-bold leading-[1.08] tracking-tight">
            {data.message}
          </h1>
          {data.genuine ? (
            <dl className="dash-list grid text-[15px]">
              {[
                ["Restaurant", data.restaurant],
                ["Table", data.table],
                ["Total", money(data.total, data.currency)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 py-3">
                  <dt className="text-slate">{k}</dt>
                  <dd className="min-w-0 truncate text-right font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      )}
    </PlainPage>
  );
}
