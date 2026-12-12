"use client";

import { Badge } from "@/components/ui";
import { IconCheck } from "@/components/ui/icons";
import {
  formatFeePct,
  type BillingInterval,
  type BillingOverview,
  type PlanId,
  type PlanSpec,
} from "@/lib/billing";
import { money } from "@/lib/format";

const FALLBACK_PLANS: PlanSpec[] = [
  {
    id: "starter",
    name: "Starter",
    monthlyGhs: 14900,
    yearlyGhs: 149000,
    onlineFeeBps: 150,
    maxTables: 20,
    maxStaff: 4,
    includedBranches: 1,
    extraBranchMonthlyGhs: 0,
    extraBranchYearlyGhs: 0,
    monthlyMessages: 500,
    messagesNote: "500 messages/mo (alerts & login codes)",
    campaignsAllowed: false,
  },
  {
    id: "growth",
    name: "Growth",
    monthlyGhs: 34900,
    yearlyGhs: 349000,
    onlineFeeBps: 100,
    maxTables: 70,
    maxStaff: 15,
    includedBranches: 3,
    extraBranchMonthlyGhs: 9900,
    extraBranchYearlyGhs: 99000,
    monthlyMessages: 1500,
    messagesNote: "1,500 messages/mo (campaigns included)",
    campaignsAllowed: true,
  },
  {
    id: "pro",
    name: "Pro",
    monthlyGhs: 74900,
    yearlyGhs: 749000,
    onlineFeeBps: 75,
    maxTables: 200,
    maxStaff: 50,
    includedBranches: 15,
    extraBranchMonthlyGhs: 9900,
    extraBranchYearlyGhs: 99000,
    monthlyMessages: 4000,
    messagesNote: "4,000 messages/mo (campaigns + win-back)",
    campaignsAllowed: true,
  },
];

const PLAN_TAGLINES: Record<PlanId, string> = {
  starter: "Everything a table needs to scan, order, and pay.",
  growth: "Know your guests, run SMS/WhatsApp campaigns, and grow to 3 branches.",
  pro: "Automate win-back, streak rewards, analytics, and up to 15 branches.",
};

export function PlanStep({
  billing,
  selectedPlan,
  interval,
  recommendedPlan,
  recommendedLabel,
  onPlanChange,
  onIntervalChange,
}: {
  billing: BillingOverview | null;
  selectedPlan: PlanId;
  interval: BillingInterval;
  recommendedPlan: PlanId;
  recommendedLabel: string;
  onPlanChange: (plan: PlanId) => void;
  onIntervalChange: (interval: BillingInterval) => void;
}) {
  const plans = billing?.plans?.length ? billing.plans : FALLBACK_PLANS;
  const yearly = interval === "yearly";
  const isActivePaid = billing?.billingStatus === "active";

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="radiogroup"
          aria-label="Billing interval"
          className="inline-flex items-center rounded-full bg-midnight/[0.06] p-1"
        >
          <button
            type="button"
            role="radio"
            aria-checked={!yearly}
            onClick={() => onIntervalChange("monthly")}
            className={`rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold transition-all ${
              !yearly ? "bg-midnight text-white shadow-sm" : "text-midnight/70 hover:text-midnight"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={yearly}
            onClick={() => onIntervalChange("yearly")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold transition-all ${
              yearly ? "bg-midnight text-white shadow-sm" : "text-midnight/70 hover:text-midnight"
            }`}
          >
            <span>Yearly</span>
            <span className="rounded-full bg-lime px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-midnight">
              2 mo free
            </span>
          </button>
        </div>

        <Badge tone={isActivePaid ? "green" : "lime"} dot>
          {isActivePaid ? `Active · ${billing?.planName}` : `30-day free trial · No card needed`}
        </Badge>
      </div>

      <div className="grid gap-3">
        {plans.map((p) => {
          const selected = selectedPlan === p.id;
          const isRecommended = recommendedPlan === p.id;
          const price = yearly ? p.yearlyGhs : p.monthlyGhs;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onPlanChange(p.id)}
              aria-pressed={selected}
              className={`grid gap-3 rounded-[22px] border p-5 text-left transition-all ${
                selected
                  ? "border-scan bg-white shadow-[0_14px_38px_-22px_rgba(46,91,255,0.45)] ring-2 ring-scan/25"
                  : "border-[rgba(11,31,51,0.1)] bg-white/80 hover:border-[rgba(11,31,51,0.25)] hover:bg-white"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`grid h-5 w-5 place-items-center rounded-full border transition ${
                      selected
                        ? "border-scan bg-scan text-white"
                        : "border-[rgba(11,31,51,0.22)] bg-white"
                    }`}
                    aria-hidden="true"
                  >
                    {selected ? <IconCheck size={12} strokeWidth={3} /> : null}
                  </span>
                  <span className="font-heading text-[19px] font-bold text-midnight">{p.name}</span>
                  {isRecommended ? <Badge tone="blue">{recommendedLabel}</Badge> : null}
                </div>
                <div className="text-right">
                  <span className="money font-heading text-[22px] font-extrabold tracking-tight text-midnight">
                    {money(price, "GHS")}
                  </span>
                  <span className="ml-1 text-[13px] text-slate">/{yearly ? "year" : "month"}</span>
                </div>
              </div>

              <p className="text-[14px] leading-5 text-slate">{PLAN_TAGLINES[p.id]}</p>

              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <span className="rounded-full bg-[rgba(46,91,255,0.08)] px-2.5 py-1 font-mono text-[11.5px] font-semibold text-scan">
                  {formatFeePct(p.onlineFeeBps)} online fee · 0% on tips
                </span>
                <span className="rounded-full bg-[rgba(11,31,51,0.05)] px-2.5 py-1 text-[12px] font-medium text-midnight">
                  Up to {p.maxTables} tables
                </span>
                <span className="rounded-full bg-[rgba(11,31,51,0.05)] px-2.5 py-1 text-[12px] font-medium text-midnight">
                  {p.maxStaff} staff
                </span>
                <span className="rounded-full bg-[rgba(11,31,51,0.05)] px-2.5 py-1 text-[12px] font-medium text-midnight">
                  {p.includedBranches} {p.includedBranches === 1 ? "branch" : "branches"}
                  {p.extraBranchMonthlyGhs > 0 ? " (+GH₵ 99/mo)" : ""}
                </span>
                <span className="rounded-full bg-[rgba(11,31,51,0.05)] px-2.5 py-1 text-[12px] font-medium text-midnight">
                  {p.monthlyMessages.toLocaleString("en-US")} msgs/mo
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <p className="text-center text-[13px] leading-5 text-slate">
        You won&apos;t be charged today. Change plans or add extra branches anytime in{" "}
        <strong className="text-midnight">Settings → Billing</strong>.
      </p>
    </div>
  );
}
