import type { DatePreset } from "@/components/ui";

export type QuietWindow = {
  weekday: number;
  startMin: number;
  endMin: number;
  label?: string;
};

export type CouponOffer = {
  id: string;
  name: string;
  kind: "percent" | "fixed";
  value: number;
  minSpend: number;
  maxDiscount: number;
  publicCode?: string;
  maxUses?: number;
  usedCount: number;
  perGuestLimit?: number;
  expiresAt?: string;
  oneTime: boolean;
  quietOnly: boolean;
  active: boolean;
  source: string;
  createdAt: string;
};

export type CouponCode = {
  id: string;
  couponId?: string;
  code: string;
  guestProfileId?: string;
  guestName?: string;
  kind: "percent" | "fixed";
  value: number;
  minSpend: number;
  maxDiscount: number;
  maxUses?: number;
  usedCount: number;
  perGuestLimit?: number;
  quietOnly: boolean;
  oneTime: boolean;
  offer: string;
  terms: string;
  status: string;
  discount?: number;
  orderTotal?: number;
  totalDiscount?: number;
  totalRevenue?: number;
  expiresAt?: string;
  createdAt: string;
  redeemedAt?: string;
  revokedAt?: string;
  source: string;
};

export type AutoRewards = {
  welcomeDisabled: boolean;
  welcomePercent: number;
  welcomeMinSpend: number;
  welcomeMaxDiscount: number;
  welcomeDays: number;
  welcomeQuiet: boolean;
  streakVisits: number;
  streakPercent: number;
};

export type CouponStats = {
  issued: number;
  active: number;
  redeemed: number;
  expired: number;
  revoked: number;
  totalUses: number;
  redemptionRate: number;
  totalDiscount: number;
  totalRevenue: number;
};

export type CouponOverview = {
  offers: CouponOffer[];
  codes: CouponCode[];
  autoRewards: AutoRewards;
  quietHours: QuietWindow[];
  quietPhrase: string;
  plan: string;
  proAllowed: boolean;
  currency: string;
  stats: CouponStats;
};

export type CustomerSummary = {
  id: string;
  name: string;
  phone: string;
  email: string;
  visitCount: number;
};

export type IssueCodeResult = {
  code: CouponCode;
  shareUrl: string;
  delivered: boolean;
  channel?: string;
  to?: string;
  warning?: string;
};

export const WEEKDAYS = [
  { value: 1, short: "Mon", full: "Monday" },
  { value: 2, short: "Tue", full: "Tuesday" },
  { value: 3, short: "Wed", full: "Wednesday" },
  { value: 4, short: "Thu", full: "Thursday" },
  { value: 5, short: "Fri", full: "Friday" },
  { value: 6, short: "Sat", full: "Saturday" },
  { value: 0, short: "Sun", full: "Sunday" },
];

export const expiryPresets: DatePreset[] = [
  { label: "In 7 days", date: () => new Date(Date.now() + 7 * 86400000) },
  { label: "In 30 days", date: () => new Date(Date.now() + 30 * 86400000) },
  { label: "In 90 days", date: () => new Date(Date.now() + 90 * 86400000) },
];

export function minutesToHHMM(min: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function hhmmToMinutes(str: string): number {
  const [h, m] = (str || "14:00").split(":").map(Number);
  return (Number.isFinite(h) ? h : 14) * 60 + (Number.isFinite(m) ? m : 0);
}

export function isZeroIsoDate(iso?: string): boolean {
  if (!iso) return true;
  return iso.startsWith("0001-01-01");
}

export function effectiveCodeStatus(c: CouponCode): "active" | "redeemed" | "expired" | "revoked" {
  if (c.status === "revoked") return "revoked";
  if (c.status === "redeemed" || (!c.oneTime && c.maxUses && c.usedCount >= c.maxUses)) {
    return "redeemed";
  }
  if (!isZeroIsoDate(c.expiresAt) && c.expiresAt && new Date(c.expiresAt).getTime() <= Date.now()) {
    return "expired";
  }
  return "active";
}

export function sourceLabel(src: string): string {
  switch (src) {
    case "welcome":
      return "Receipt reward";
    case "streak":
      return "Loyalty streak";
    case "promo":
      return "Promo code";
    case "recovery":
      return "Apology";
    case "winback":
      return "Win-back";
    default:
      return "Manual";
  }
}

export function shareLinkFor(code: string): string {
  if (typeof window !== "undefined") {
    return `${window.location.origin}/c/${encodeURIComponent(code)}`;
  }
  return `/c/${encodeURIComponent(code)}`;
}
