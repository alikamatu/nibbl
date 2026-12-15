"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import { Badge, Button, EmptyState, SkeletonRows, useToast } from "@/components/ui";
import { IconBell } from "@/components/ui/icons";
import { when } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type Call = {
  id: string;
  tableLabel: string;
  reason: string;
  status: string;
  createdAt: string;
  responseSeconds: number;
};

type CallQueueResp = {
  calls: Call[];
  averageResponseSeconds: number;
  totalCalls?: number;
  openCalls?: number;
  byReason?: Record<string, number>;
};

const reasonName: Record<string, string> = { water: "Water", bill: "The bill", help: "Help" };
const statusTone = (s: string) => (s === "open" ? "red" : s === "done" ? "neutral" : "amber");
const statusName = (s: string) => (s === "open" ? "Waiting" : s === "done" ? "Done" : "On the way");

export default function CallsPage() {
  const toast = useToast();
  const { can } = useAccess();
  const filter = usePeriodBranch({ defaultPreset: "today" });
  const [data, setData] = useState<CallQueueResp | null>(null);
  const [busy, setBusy] = useState("");

  const queryRef = useRef("");
  queryRef.current = filter.buildQuery();

  const load = useCallback(async () => {
    try {
      setData(await staffApi<CallQueueResp>(`/api/calls${queryRef.current}`));
    } catch (e) {
      toast.error(errText(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load, filter.fromIso, filter.toIso, filter.branchId]);

  useEffect(() => {
    const onLive = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === "calls.changed") void load();
    };
    window.addEventListener("nibbl:live", onLive);
    const t = setInterval(() => void load(), 4000);
    return () => {
      window.removeEventListener("nibbl:live", onLive);
      clearInterval(t);
    };
  }, [load]);

  async function act(c: Call, done: boolean) {
    setBusy(c.id + done);
    try {
      await staffApi(`/api/calls/${c.id}/${done ? "done" : "ack"}`, {
        method: "POST",
        body: "{}",
      });
      await load();
      toast.success(done ? `${c.tableLabel} is sorted.` : `${c.tableLabel} knows you're coming.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  const avg = data?.averageResponseSeconds;
  const waiting = data?.calls.filter((c) => c.status === "open").length ?? 0;
  const totalCalls = data?.totalCalls ?? data?.calls.length ?? 0;
  const byReason = data?.byReason ?? {};

  return (
    <>
      <PageHeader
        title="Waiter calls"
        description={`Water, the bill or a hand. ${filter.periodLabel} · ${filter.activeBranchName}.`}
      />

      <PeriodBranchBar state={filter} className="mb-5" />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="dash-stat">
          <p className="label text-slate">Waiting now</p>
          <p className={`dash-stat-value ${waiting > 0 ? "text-alert" : ""}`}>
            {data ? waiting : "–"}
          </p>
          <p className="text-[13px] text-slate">
            {data?.openCalls ? `${data.openCalls} active total` : "All caught up"}
          </p>
        </div>
        <div className="dash-stat">
          <p className="label text-slate">Total calls</p>
          <p className="dash-stat-value">{data ? totalCalls : "–"}</p>
          <p className="text-[13px] text-slate">{filter.periodLabel}</p>
        </div>
        <div className="dash-stat">
          <p className="label text-slate">Avg. response</p>
          <p className="dash-stat-value">{avg ? `${avg}s` : "–"}</p>
          <p className="text-[13px] text-slate">{filter.activeBranchName}</p>
        </div>
        <div className="dash-stat">
          <p className="label text-slate">By request</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone="blue">Water {byReason.water || 0}</Badge>
            <Badge tone="amber">Bill {byReason.bill || 0}</Badge>
            <Badge tone="neutral">Help {byReason.help || 0}</Badge>
          </div>
        </div>
      </div>

      {!data ? (
        <SkeletonRows rows={3} height={88} />
      ) : data.calls.length === 0 ? (
        <EmptyState icon={<IconBell size={26} />} title="No calls in this period">
          When a guest taps Call waiter, it shows up here straight away.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {data.calls.map((c) => (
            <li key={c.id} className="dash-row flex-wrap sm:flex-nowrap">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${c.status === "open" ? "bg-[rgba(215,38,61,0.1)] text-alert" : "bg-[rgba(11,31,51,0.05)] text-slate"}`}
                  aria-hidden="true"
                >
                  <IconBell size={20} />
                </span>
                <div className="min-w-0">
                  <p className="truncate font-heading text-[17px] font-bold leading-6">
                    {c.tableLabel}
                  </p>
                  <p className="text-[13px] text-slate">
                    {reasonName[c.reason] || c.reason} · {when(c.createdAt)}
                  </p>
                </div>
              </div>
              <Badge tone={statusTone(c.status)} dot live={c.status === "open"}>
                {statusName(c.status)}
              </Badge>
              {c.status !== "done" && can("calls.update") ? (
                <div className="flex w-full gap-2 sm:w-auto">
                  {c.status === "open" ? (
                    <Button
                      size="sm"
                      className="flex-1 sm:flex-none"
                      loading={busy === c.id + false}
                      onClick={() => act(c, false)}
                    >
                      On my way
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="soft"
                    className="flex-1 sm:flex-none"
                    loading={busy === c.id + true}
                    onClick={() => act(c, true)}
                  >
                    Done
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
