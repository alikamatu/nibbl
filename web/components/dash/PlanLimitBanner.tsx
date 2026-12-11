"use client";

import { Badge, LinkButton } from "@/components/ui";
import { IconChevronRight } from "@/components/ui/icons";
import type { PlanId } from "@/lib/billing";

export function PlanUsageBadge({
  used,
  limit,
  noun,
}: {
  used: number;
  limit: number;
  noun: string;
}) {
  const atLimit = limit > 0 && used >= limit;
  const nearLimit = !atLimit && limit > 0 && used / limit >= 0.85;
  return (
    <Badge tone={atLimit ? "amber" : nearLimit ? "blue" : "neutral"}>
      {used} / {limit} {noun}
    </Badge>
  );
}

export function PlanLimitBanner({
  plan,
  used,
  limit,
  resource,
  upgradeHint,
  errorMessage,
}: {
  plan?: PlanId;
  used?: number;
  limit?: number;
  resource: "tables" | "staff" | "branches" | "campaigns";
  upgradeHint?: string;
  errorMessage?: string;
}) {
  const reached =
    typeof used === "number" && typeof limit === "number" && limit > 0 && used >= limit;
  if (!reached && !errorMessage) return null;

  const planLabel = plan === "pro" ? "Pro" : plan === "growth" ? "Growth" : "Starter";

  let title = `${planLabel} plan limit reached`;
  let body =
    errorMessage ||
    upgradeHint ||
    "Upgrade your plan in Settings → Billing to unlock higher limits.";
  let cta = "Upgrade plan";

  if (!errorMessage) {
    if (resource === "tables") {
      if (plan === "starter") {
        body = `You're using all ${limit} tables on Starter. Upgrade to Growth (70 tables) or Pro (200 tables) to add more.`;
      } else if (plan === "growth") {
        body = `You're using all ${limit} tables on Growth. Upgrade to Pro (200 tables) to add more.`;
      } else {
        body = `You've reached the ${limit}-table allowance on Pro.`;
      }
    } else if (resource === "staff") {
      if (plan === "starter") {
        body = `You're using all ${limit} active staff logins on Starter. Upgrade to Growth (15 staff) or Pro (50 staff) to invite more teammates.`;
      } else if (plan === "growth") {
        body = `You're using all ${limit} active staff logins on Growth. Upgrade to Pro (50 staff) to invite more teammates.`;
      } else {
        body = `You've reached the ${limit}-staff allowance on Pro.`;
      }
    } else if (resource === "branches") {
      if (plan === "starter") {
        body =
          "Starter includes 1 branch. Upgrade to Growth (3 branches) or Pro (15 branches) to run multiple locations.";
      } else if (plan === "growth") {
        body = `You're using all ${limit} covered branches on Growth. Add an extra branch (+GH₵ 99/month) or upgrade to Pro (15 branches).`;
        cta = "Add branch or upgrade";
      } else {
        body = `You're using all ${limit} covered branches on Pro. Add an extra branch (+GH₵ 99/month) in Billing.`;
        cta = "Add extra branch";
      }
    }
  } else if (/trial has ended|renewal is due|cancelled/i.test(errorMessage)) {
    title = "Subscription needed";
    cta = "Choose a plan";
  }

  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-[22px] border border-[rgba(46,91,255,0.18)] bg-[linear-gradient(135deg,#f4f7ff_0%,#eef3ff_100%)] p-4 sm:px-5">
      <div className="min-w-0 flex-1">
        <p className="font-heading text-[15px] font-bold text-midnight">{title}</p>
        <p className="mt-0.5 text-[13.5px] leading-5 text-slate">{body}</p>
      </div>
      <LinkButton
        href="/dashboard/settings#billing"
        size="sm"
        variant="primary"
        trailing={<IconChevronRight size={15} />}
      >
        {cta}
      </LinkButton>
    </div>
  );
}
