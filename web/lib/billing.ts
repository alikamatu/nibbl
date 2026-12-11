import { ApiError } from "./api";
import { staffApi } from "@/components/dash/Shell";

export type PlanId = "starter" | "growth" | "pro";
export type BillingInterval = "monthly" | "yearly";

export type PlanSpec = {
  id: PlanId;
  name: string;
  monthlyGhs: number;
  yearlyGhs: number;
  onlineFeeBps: number;
  maxTables: number;
  maxStaff: number;
  includedBranches: number;
  extraBranchMonthlyGhs: number;
  extraBranchYearlyGhs: number;
  monthlyMessages: number;
  messagesNote: string;
  campaignsAllowed: boolean;
};

export type BillingUsage = {
  tables: number;
  maxTables: number;
  staff: number;
  maxStaff: number;
  branches: number;
  includedBranches: number;
  allowedBranches: number;
  extraBranches: number;
  messageCredits: number;
  monthlyMessages: number;
  messagesUsedMonth?: number;
  monthlyRemaining?: number;
  extraMessageCredits?: number;
  messageUsageMonth?: string;
};

export type MessagePack = {
  id: string;
  name: string;
  messages: number;
  priceGhs: number;
  perUnitHint: string;
};

export type MessagingSummary = {
  month: string;
  plan: PlanId;
  planName: string;
  campaignsAllowed: boolean;
  monthlyAllowance: number;
  monthlyUsed: number;
  monthlyRemaining: number;
  extraCredits: number;
  totalAvailable: number;
  providers: {
    sms: string;
    whatsapp: string;
    email: string;
  };
  counts: {
    total: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    logged: number;
    skipped: number;
    fallbacks: number;
  };
  packs: MessagePack[];
  webhooks: {
    arkesel: string;
    whatsapp: string;
  };
};

export type BillingInvoice = {
  id: string;
  reference: string;
  kind: "subscription" | "extra_branches" | "message_pack";
  plan: PlanId;
  interval: BillingInterval;
  extraBranches: number;
  addedBranches?: number;
  messageCredits?: number;
  packId?: string;
  amount: number;
  currency: string;
  status: string;
  channel?: string;
  createdAt: string;
  paidAt?: string;
};

export type BillingOverview = {
  plan: PlanId;
  planName: string;
  onlineFeeBps: number;
  billingStatus: "trialing" | "trial_expired" | "active" | "past_due" | "cancelled";
  billingInterval: BillingInterval;
  trialEndsAt?: string;
  trialDaysLeft: number;
  currentPeriodEnd?: string;
  extraBranches: number;
  cardBrand?: string;
  cardLast4?: string;
  paystackMode: "live" | "test" | "mock";
  currency: string;
  usage: BillingUsage;
  plans: PlanSpec[];
  invoices: BillingInvoice[];
};

export type BillingCheckoutStart = {
  reference: string;
  authorizationUrl: string;
  amount: number;
  currency: string;
  mock: boolean;
};

export function isPlanLimitError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.code === "plan_limit" || err.code === "subscription_required" || err.status === 402)
  );
}

export function formatFeePct(bps: number): string {
  const val = bps / 100;
  return `${Number.isInteger(val) ? val : val}%`;
}

export function isMessageCreditsError(err: unknown): boolean {
  return err instanceof ApiError && err.code === "message_credits_required";
}

export const billingApi = {
  get: () => staffApi<BillingOverview>("/api/billing"),
  messagingSummary: () => staffApi<MessagingSummary>("/api/messages/summary"),
  switchTrialPlan: (plan: PlanId, interval: BillingInterval) =>
    staffApi<BillingOverview>("/api/billing/trial-plan", {
      method: "POST",
      body: JSON.stringify({ plan, interval }),
    }),
  checkout: (input: {
    plan: PlanId;
    interval: BillingInterval;
    extraBranches: number;
    channel?: string;
  }) =>
    staffApi<BillingCheckoutStart>("/api/billing/checkout", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  addExtraBranches: (addBranches: number, channel?: string) =>
    staffApi<BillingCheckoutStart>("/api/billing/extra-branches", {
      method: "POST",
      body: JSON.stringify({ addBranches, channel }),
    }),
  buyMessagePack: (packId: string, channel?: string) =>
    staffApi<BillingCheckoutStart>("/api/billing/message-pack", {
      method: "POST",
      body: JSON.stringify({ packId, channel }),
    }),
  verify: (reference: string, mock = false) =>
    staffApi<BillingOverview>("/api/billing/verify", {
      method: "POST",
      body: JSON.stringify({ reference, mock }),
    }),
};
