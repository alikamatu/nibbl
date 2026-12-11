"use client";

import { useEffect, useState } from "react";
import { errText } from "@/components/dash/Shell";
import { Alert, Badge, Button, Skeleton, Stepper, useToast } from "@/components/ui";
import {
  billingApi,
  formatFeePct,
  type BillingInterval,
  type BillingOverview,
  type PlanId,
} from "@/lib/billing";
import { money, when } from "@/lib/format";
import { auth, readSession, saveSession } from "@/lib/session";

export function BillingCard({ onPlanChanged }: { onPlanChanged?: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<BillingOverview | null>(null);
  const [err, setErr] = useState("");
  const [selectedPlan, setSelectedPlan] = useState<PlanId>("starter");
  const [interval, setInterval] = useState<BillingInterval>("monthly");
  const [extraBranches, setExtraBranches] = useState(0);
  const [addBranchQty, setAddBranchQty] = useState(1);
  const [busy, setBusy] = useState("");

  async function refreshSession() {
    try {
      const me = await auth.me();
      const existing = readSession();
      const token =
        typeof window !== "undefined" ? localStorage.getItem("nibbl.staff.token") || "" : "";
      if (token) {
        saveSession({
          token,
          staff: me.staff,
          restaurant: me.restaurant,
          branches: existing?.branches,
        });
      }
    } catch {
      /* ignore transient refresh failure */
    }
  }

  async function load() {
    try {
      const res = await billingApi.get();
      setData(res);
      setSelectedPlan(res.plan);
      setInterval(res.billingInterval || "monthly");
      setExtraBranches(res.extraBranches || 0);
      setErr("");
    } catch (e) {
      setErr(errText(e));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  if (err && !data) {
    return (
      <section id="billing" className="u-surface u-surface-pad">
        <Alert tone="error">{err}</Alert>
      </section>
    );
  }
  if (!data) {
    return <Skeleton className="h-[340px] rounded-[24px]" />;
  }

  const targetSpec = data.plans.find((p) => p.id === selectedPlan) || data.plans[0];
  const effectiveExtra = selectedPlan === "starter" ? 0 : extraBranches;
  const basePrice = interval === "yearly" ? targetSpec.yearlyGhs : targetSpec.monthlyGhs;
  const extraPrice =
    interval === "yearly"
      ? effectiveExtra * targetSpec.extraBranchYearlyGhs
      : effectiveExtra * targetSpec.extraBranchMonthlyGhs;
  const checkoutTotal = basePrice + extraPrice;

  const isTrialing = data.billingStatus === "trialing";
  const isTrialExpired = data.billingStatus === "trial_expired";
  const isActive = data.billingStatus === "active";

  async function handleSwitchTrial() {
    setBusy("trial");
    setErr("");
    try {
      const updated = await billingApi.switchTrialPlan(selectedPlan, interval);
      setData(updated);
      await refreshSession();
      onPlanChanged?.();
      toast.success(`Switched your free trial to ${updated.planName}.`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function handleCheckout() {
    setBusy("checkout");
    setErr("");
    try {
      const res = await billingApi.checkout({
        plan: selectedPlan,
        interval,
        extraBranches: effectiveExtra,
      });
      window.location.href = res.authorizationUrl;
    } catch (e) {
      setErr(errText(e));
      setBusy("");
    }
  }

  async function handleAddExtraBranches() {
    setBusy("extra");
    setErr("");
    try {
      const res = await billingApi.addExtraBranches(addBranchQty);
      window.location.href = res.authorizationUrl;
    } catch (e) {
      setErr(errText(e));
      setBusy("");
    }
  }

  const statusBadge = isTrialing ? (
    <Badge tone="lime" dot>
      Free trial · {data.trialDaysLeft} {data.trialDaysLeft === 1 ? "day" : "days"} left
    </Badge>
  ) : isTrialExpired ? (
    <Badge tone="amber" dot>
      Trial ended
    </Badge>
  ) : isActive ? (
    <Badge tone="green" dot>
      Active ({data.billingInterval})
    </Badge>
  ) : (
    <Badge tone="amber" dot>
      Renewal due
    </Badge>
  );

  return (
    <section id="billing" className="u-surface u-surface-pad scroll-mt-24 grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="dash-section-title">Plan &amp; subscription billing</h2>
            {statusBadge}
          </div>
          <p className="mt-1 text-[14px] leading-5 text-slate">
            Currently on <strong className="text-midnight">{data.planName}</strong> ·{" "}
            {formatFeePct(data.onlineFeeBps)} online order fee (0% on tips).
            {data.currentPeriodEnd && isActive
              ? ` Paid through ${new Date(data.currentPeriodEnd).toLocaleDateString()}.`
              : data.trialEndsAt && isTrialing
                ? ` No-card trial runs until ${new Date(data.trialEndsAt).toLocaleDateString()}.`
                : ""}
          </p>
        </div>
        {data.cardLast4 ? (
          <Badge tone="neutral">
            {(data.cardBrand || "Card").toUpperCase()} •••• {data.cardLast4}
          </Badge>
        ) : null}
      </div>

      {/* Live Usage Bars */}
      <div className="grid gap-3 rounded-[18px] bg-[#f7f9fc] p-4 sm:grid-cols-2 lg:grid-cols-4">
        <UsageMeter label="Tables" used={data.usage.tables} max={data.usage.maxTables} />
        <UsageMeter label="Active staff" used={data.usage.staff} max={data.usage.maxStaff} />
        <UsageMeter
          label="Branches"
          used={data.usage.branches}
          max={data.usage.allowedBranches}
          sub={
            data.usage.extraBranches > 0
              ? `${data.usage.includedBranches} incl. + ${data.usage.extraBranches} extra`
              : `${data.usage.includedBranches} included`
          }
        />
        <UsageMeter
          label="Monthly messages"
          used={data.usage.messagesUsedMonth ?? 0}
          max={data.usage.monthlyMessages}
          sub={
            data.usage.extraMessageCredits
              ? `${(data.usage.monthlyRemaining ?? 0).toLocaleString("en-US")} left + ${data.usage.extraMessageCredits.toLocaleString("en-US")} extra`
              : `${data.usage.messageCredits.toLocaleString("en-US")} remaining`
          }
        />
      </div>

      {/* Interval Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="radiogroup"
          aria-label="Subscription billing interval"
          className="inline-flex items-center rounded-full bg-midnight/[0.06] p-1"
        >
          <button
            type="button"
            role="radio"
            aria-checked={interval === "monthly"}
            onClick={() => setInterval("monthly")}
            className={`rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold transition-all ${
              interval === "monthly"
                ? "bg-midnight text-white shadow-sm"
                : "text-midnight/70 hover:text-midnight"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={interval === "yearly"}
            onClick={() => setInterval("yearly")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold transition-all ${
              interval === "yearly"
                ? "bg-midnight text-white shadow-sm"
                : "text-midnight/70 hover:text-midnight"
            }`}
          >
            <span>Yearly (10×)</span>
            <span className="rounded-full bg-lime px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-midnight">
              2 mo free
            </span>
          </button>
        </div>
        <span className="font-mono text-[12px] text-slate">
          Paystack{" "}
          {data.paystackMode === "live"
            ? "Live"
            : data.paystackMode === "test"
              ? "Test"
              : "Sandbox"}{" "}
          · Card &amp; Mobile Money
        </span>
      </div>

      {/* Plan Picker Cards */}
      <div className="grid gap-3 md:grid-cols-3">
        {data.plans.map((p) => {
          const active = selectedPlan === p.id;
          const current = data.plan === p.id;
          const price = interval === "yearly" ? p.yearlyGhs : p.monthlyGhs;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setSelectedPlan(p.id);
                if (p.id === "starter") setExtraBranches(0);
              }}
              className={`grid content-between gap-3 rounded-[20px] border p-4 text-left transition-all ${
                active
                  ? "border-scan bg-[rgba(46,91,255,0.04)] ring-2 ring-scan/20"
                  : "border-[rgba(11,31,51,0.1)] bg-white hover:border-[rgba(11,31,51,0.25)]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-heading text-[17px] font-bold text-midnight">{p.name}</span>
                  {current ? <Badge tone="blue">Current</Badge> : null}
                </div>
                <p className="mt-2 font-heading text-[22px] font-extrabold tracking-tight text-midnight">
                  {money(price, data.currency)}
                  <span className="ml-1 font-sans text-[13px] font-normal text-slate">
                    /{interval === "yearly" ? "yr" : "mo"}
                  </span>
                </p>
                <p className="mt-1 font-mono text-[12px] text-scan">
                  {formatFeePct(p.onlineFeeBps)} online order fee
                </p>
                <ul className="mt-3 grid gap-1 text-[12.5px] text-slate">
                  <li>
                    Up to {p.maxTables} tables · {p.maxStaff} staff
                  </li>
                  <li>
                    {p.includedBranches} {p.includedBranches === 1 ? "branch" : "branches"} included
                    {p.extraBranchMonthlyGhs > 0 ? " (+GH₵ 99/mo extra)" : ""}
                  </li>
                  <li>{p.messagesNote}</li>
                </ul>
              </div>
            </button>
          );
        })}
      </div>

      {/* Extra branches configurator on Growth & Pro */}
      {selectedPlan !== "starter" ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[18px] border border-[rgba(11,31,51,0.08)] bg-[#fafbfd] p-4">
          <div className="min-w-0">
            <p className="font-semibold text-midnight">
              Extra branches ({targetSpec.includedBranches} included on {targetSpec.name})
            </p>
            <p className="text-[13px] text-slate">
              Add extra branches at GH₵ 99/month each (GH₵ 990/year on yearly billing). Total
              covered:{" "}
              <strong className="text-midnight">
                {targetSpec.includedBranches + effectiveExtra} branches
              </strong>
              .
            </p>
          </div>
          <Stepper
            label="Extra branches"
            value={effectiveExtra}
            min={Math.max(0, data.usage.branches - targetSpec.includedBranches)}
            max={50}
            onChange={setExtraBranches}
          />
        </div>
      ) : null}

      {err ? <Alert tone="error">{err}</Alert> : null}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[rgba(11,31,51,0.08)] pt-4">
        <div>
          <p className="text-[13px] text-slate">Amount due via Paystack</p>
          <p className="money font-heading text-[22px] font-extrabold text-midnight">
            {money(checkoutTotal, data.currency)}
            <span className="ml-1.5 font-sans text-[13px] font-normal text-slate">
              /{interval === "yearly" ? "year" : "month"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {isTrialing && selectedPlan !== data.plan && effectiveExtra === 0 ? (
            <Button
              variant="soft"
              loading={busy === "trial"}
              disabled={!!busy && busy !== "trial"}
              onClick={handleSwitchTrial}
            >
              Switch trial to {targetSpec.name} (free)
            </Button>
          ) : null}
          <Button
            variant="primary"
            loading={busy === "checkout"}
            disabled={!!busy && busy !== "checkout"}
            onClick={handleCheckout}
          >
            {isActive && selectedPlan === data.plan && interval === data.billingInterval
              ? `Renew ${targetSpec.name} with Paystack`
              : `Subscribe to ${targetSpec.name} with Paystack`}
          </Button>
        </div>
      </div>

      {/* Quick mid-cycle add extra branch for active Growth/Pro subscribers */}
      {isActive && data.plan !== "starter" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-midnight p-4 text-white">
          <div className="min-w-0">
            <p className="font-heading text-[15px] font-bold">Need another location right now?</p>
            <p className="text-[13px] text-white/75">
              Purchase additional branches immediately (+
              {data.billingInterval === "yearly" ? "GH₵ 990/yr" : "GH₵ 99/mo"} per branch).
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <Stepper
              size="sm"
              label="Branches to add"
              value={addBranchQty}
              min={1}
              max={20}
              onChange={setAddBranchQty}
            />
            <Button
              variant="lime"
              size="sm"
              loading={busy === "extra"}
              disabled={!!busy && busy !== "extra"}
              onClick={handleAddExtraBranches}
            >
              Add +{addBranchQty} {addBranchQty === 1 ? "branch" : "branches"}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Billing history */}
      {data.invoices.length > 0 ? (
        <div className="border-t border-[rgba(11,31,51,0.08)] pt-4">
          <p className="label text-slate">Recent billing activity</p>
          <ul className="dash-list mt-2">
            {data.invoices.slice(0, 6).map((inv) => (
              <li
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13.5px]"
              >
                <div className="min-w-0">
                  <span className="font-semibold capitalize text-midnight">
                    {inv.kind === "extra_branches"
                      ? `+${inv.addedBranches || 1} extra branch (${inv.plan})`
                      : inv.kind === "message_pack"
                        ? `+${(inv.messageCredits || 0).toLocaleString("en-US")} extra messages`
                        : `${inv.plan} (${inv.interval})`}
                  </span>
                  <span className="ml-2 font-mono text-[12px] text-slate">
                    {when(inv.paidAt || inv.createdAt)}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Badge
                    tone={
                      inv.status === "success"
                        ? "green"
                        : inv.status === "failed"
                          ? "amber"
                          : "neutral"
                    }
                  >
                    {inv.status === "success" ? "Paid" : inv.status}
                  </Badge>
                  <span className="money font-semibold text-midnight">
                    {money(inv.amount, inv.currency)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function UsageMeter({
  label,
  used,
  max,
  sub,
  invert = false,
}: {
  label: string;
  used: number;
  max: number;
  sub?: string;
  invert?: boolean;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, used / max)) : 0;
  const pct = Math.round(ratio * 100);
  const warn = invert ? ratio <= 0.15 : ratio >= 0.9;

  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[12.5px] font-medium text-slate">{label}</span>
        <span className="font-mono text-[12.5px] font-bold text-midnight">
          {used.toLocaleString("en-US")} / {max.toLocaleString("en-US")}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-midnight/10">
        <div
          className={`h-full rounded-full transition-all ${warn ? "bg-amber-500" : "bg-scan"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {sub ? <span className="text-[11.5px] text-slate">{sub}</span> : null}
    </div>
  );
}
