"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { staffApi } from "@/components/dash/Shell";
import { Badge, DateRangePicker, Segmented, Select } from "@/components/ui";
import { IconBranches, IconLock } from "@/components/ui/icons";
import { useAccess } from "@/lib/rbac";

export type PeriodPreset = "today" | "week" | "month" | "all" | "custom";

export type BranchOption = {
  id: string;
  name: string;
  address?: string;
  isPrimary?: boolean;
};

let cachedBranches: BranchOption[] | null = null;
let branchesPromise: Promise<BranchOption[]> | null = null;

function loadBranches(): Promise<BranchOption[]> {
  if (cachedBranches) return Promise.resolve(cachedBranches);
  if (!branchesPromise) {
    branchesPromise = staffApi<BranchOption[]>("/api/branches")
      .then((list) => {
        cachedBranches = Array.isArray(list) ? list : [];
        return cachedBranches;
      })
      .catch(() => {
        branchesPromise = null;
        return [];
      });
  }
  return branchesPromise;
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function rangeForPreset(preset: PeriodPreset): { from: Date; to: Date } {
  const now = new Date();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  switch (preset) {
    case "today":
      return { from: todayStart, to: todayEnd };
    case "week":
      return { from: startOfDay(addDays(now, -6)), to: todayEnd };
    case "month":
      return { from: startOfDay(addDays(now, -29)), to: todayEnd };
    default:
      return { from: startOfDay(addDays(now, -29)), to: todayEnd };
  }
}

export function usePeriodBranch(opts?: { defaultPreset?: PeriodPreset }) {
  const defaultPreset = opts?.defaultPreset ?? "today";
  const access = useAccess();
  const [preset, setPresetState] = useState<PeriodPreset>(defaultPreset);
  const [range, setRangeState] = useState<{ from: Date; to: Date }>(() =>
    rangeForPreset(defaultPreset === "all" ? "month" : defaultPreset)
  );
  const [selectedBranch, setSelectedBranch] = useState<string>("");
  const [branches, setBranches] = useState<BranchOption[]>(() => cachedBranches ?? []);

  useEffect(() => {
    let alive = true;
    loadBranches().then((list) => {
      if (alive) setBranches(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Branch-assigned non-owner staff are always locked to their assigned branch.
  const effectiveBranchId = access.canSeeAllBranches ? selectedBranch : access.branchId;

  function setPreset(next: PeriodPreset) {
    setPresetState(next);
    if (next === "today" || next === "week" || next === "month") {
      setRangeState(rangeForPreset(next));
    }
  }

  function setRange(next: { from: Date; to: Date }) {
    setRangeState({ from: startOfDay(next.from), to: endOfDay(next.to) });
    setPresetState("custom");
  }

  function setBranchId(next: string) {
    if (!access.canSeeAllBranches) return;
    setSelectedBranch(next === "all" ? "" : next);
  }

  const fromIso = preset === "all" ? "" : range.from.toISOString();
  const toIso = preset === "all" ? "" : range.to.toISOString();

  const activeBranchName = useMemo(() => {
    if (!effectiveBranchId) return "All branches";
    return branches.find((b) => b.id === effectiveBranchId)?.name || "Assigned branch";
  }, [branches, effectiveBranchId]);

  const periodLabel = useMemo(() => {
    switch (preset) {
      case "today":
        return "Today";
      case "week":
        return "Last 7 days";
      case "month":
        return "Last 30 days";
      case "all":
        return "All time";
      case "custom":
        return `${range.from.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${range.to.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
    }
  }, [preset, range]);

  function buildQuery(extra?: Record<string, string | undefined | null>) {
    const params = new URLSearchParams();
    if (fromIso) params.set("from", fromIso);
    if (toIso) params.set("to", toIso);
    if (effectiveBranchId) params.set("branchId", effectiveBranchId);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        if (v !== undefined && v !== null && v !== "" && v !== "all") {
          params.set(k, v);
        }
      }
    }
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  }

  return {
    preset,
    setPreset,
    range,
    setRange,
    branchId: effectiveBranchId,
    setBranchId,
    branches,
    activeBranchName,
    canSeeAllBranches: access.canSeeAllBranches,
    lockedBranch: !access.canSeeAllBranches && !!access.branchId,
    fromIso,
    toIso,
    periodLabel,
    buildQuery,
  };
}

export type PeriodBranchState = ReturnType<typeof usePeriodBranch>;

export function PeriodBranchBar({
  state,
  allowAll = false,
  showCustom = true,
  hidePeriod = false,
  extra,
  className = "",
}: {
  state: PeriodBranchState;
  allowAll?: boolean;
  showCustom?: boolean;
  hidePeriod?: boolean;
  extra?: ReactNode;
  className?: string;
}) {
  const periodOptions = useMemo(() => {
    const opts: { value: PeriodPreset; label: string }[] = [
      { value: "today", label: "Today" },
      { value: "week", label: "7 days" },
      { value: "month", label: "30 days" },
    ];
    if (allowAll) opts.push({ value: "all", label: "All time" });
    if (showCustom) opts.push({ value: "custom", label: "Custom" });
    return opts;
  }, [allowAll, showCustom]);

  const branchOptions = useMemo(() => {
    const opts = [{ value: "all", label: "All branches (Overall)" }];
    for (const b of state.branches) {
      opts.push({
        value: b.id,
        label: b.isPrimary ? `${b.name} · Primary` : b.name,
      });
    }
    return opts;
  }, [state.branches]);

  return (
    <div
      className={`u-surface flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-2.5 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {!hidePeriod && (
          <Segmented
            size="sm"
            label="Time period"
            value={state.preset}
            onChange={state.setPreset}
            options={periodOptions}
          />
        )}
        {!hidePeriod && state.preset === "custom" && (
          <DateRangePicker
            value={state.range}
            onChange={state.setRange}
            maxDate={new Date()}
            align="start"
          />
        )}
        {extra}
      </div>

      <div className="flex items-center gap-2">
        {state.lockedBranch ? (
          <Badge tone="blue" className="gap-1.5 px-3 py-1.5 text-xs">
            <IconLock size={12} />
            {state.activeBranchName}
          </Badge>
        ) : state.branches.length > 0 ? (
          <div className="flex items-center gap-1.5">
            <span className="hidden text-slate sm:inline-flex" aria-hidden="true">
              <IconBranches size={15} />
            </span>
            <Select
              size="sm"
              aria-label="Filter by branch"
              sheetTitle="Branch filter"
              value={state.branchId || "all"}
              onChange={(v) => state.setBranchId(v)}
              options={branchOptions}
              className="min-w-[185px]"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
