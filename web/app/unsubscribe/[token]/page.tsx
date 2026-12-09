"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Skeleton } from "@/components/ui";
import { IconCheck } from "@/components/ui/icons";
import { api } from "@/lib/api";

export default function UnsubPage() {
  const { token } = useParams<{ token: string }>();
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState(false);
  useEffect(() => {
    api<{ message: string }>(`/api/unsubscribe/${token}`, { method: "POST" })
      .then((r) => {
        setMsg(r.message);
        setOk(true);
      })
      .catch((e) => setMsg(e instanceof Error ? e.message : "That link didn't work."));
  }, [token]);
  return (
    <PlainPage>
      {!msg ? (
        <div className="grid gap-4" role="status" aria-label="One moment">
          <Skeleton className="h-10 w-4/5" />
          <Skeleton className="h-5 w-1/2" />
        </div>
      ) : (
        <div className="u-surface u-surface-pad grid gap-4" role="status">
          {ok ? (
            <span className="u-check-badge" aria-hidden="true">
              <IconCheck size={30} strokeWidth={2.4} />
            </span>
          ) : null}
          <h1 className="font-heading text-[30px] font-bold leading-[1.08] tracking-tight">
            {msg}
          </h1>
        </div>
      )}
    </PlainPage>
  );
}
