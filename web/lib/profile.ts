import type { BrandSurface } from "./brandTheme";

export type Socials = {
  instagram?: string;
  facebook?: string;
  tiktok?: string;
  x?: string;
};

export type DayHours = {
  day: number; // 0 = Monday .. 6 = Sunday
  closed: boolean;
  open?: string;
  close?: string;
};

export type OnboardingStepKey =
  | "plan"
  | "brand"
  | "cover"
  | "contact"
  | "online"
  | "hours"
  | "bills"
  | "tables"
  | "menu"
  | "staff";

export type OnboardingState = {
  steps?: Record<string, "done" | "skipped" | string>;
  completedAt?: string | null;
};

export type RestaurantProfile = {
  id: string;
  name: string;
  slug?: string;
  plan: string;
  address: string;
  phone: string;
  timezone: string;
  currency: string;
  serviceChargeBps: number;
  taxBps: number;
  taxLabel: string;
  googleReviewUrl: string;
  receiptQr: boolean;
  welcomePercent: number;
  messageCredits: number;
  logoUrl?: string;
  coverUrl?: string;
  brandColor?: string;
  brandAccent?: string;
  brandSurface?: BrandSurface;
  description?: string;
  contactEmail?: string;
  whatsapp?: string;
  website?: string;
  mapsUrl?: string;
  socials?: Socials;
  hours?: DayHours[];
  onboarding?: OnboardingState;
};

export type OnboardingStepMeta = {
  key: OnboardingStepKey;
  title: string;
  shortTitle: string;
  subtitle: string;
  skippable: boolean;
};

export const ONBOARDING_STEPS: OnboardingStepMeta[] = [
  {
    key: "plan",
    title: "Choose your plan",
    shortTitle: "Plan",
    subtitle: "Start with a 30-day free trial — no card needed. Switch or subscribe anytime.",
    skippable: false,
  },
  {
    key: "brand",
    title: "Your brand",
    shortTitle: "Brand",
    subtitle: "Your logo, restaurant name, brand colors, and one-line intro for guests.",
    skippable: false,
  },
  {
    key: "cover",
    title: "Cover photo",
    shortTitle: "Cover photo",
    subtitle: "A banner across the top of your guest menu.",
    skippable: true,
  },
  {
    key: "contact",
    title: "Contact details",
    shortTitle: "Contact",
    subtitle: "Phone, guest WhatsApp, public email, and street address.",
    skippable: true,
  },
  {
    key: "online",
    title: "Online & Google links",
    shortTitle: "Online & links",
    subtitle: "Website, social profiles, Google Maps, and Google reviews.",
    skippable: true,
  },
  {
    key: "hours",
    title: "Hours & timezone",
    shortTitle: "Hours & timezone",
    subtitle: "Opening hours for guests and the timezone for orders and reports.",
    skippable: true,
  },
  {
    key: "bills",
    title: "Bill settings",
    shortTitle: "Bill settings",
    subtitle: "Service charge and tax added to every guest bill.",
    skippable: true,
  },
  {
    key: "tables",
    title: "Your first tables",
    shortTitle: "Tables & QR",
    subtitle: "Name and create your tables with QR cards ready to print.",
    skippable: true,
  },
  {
    key: "menu",
    title: "First menu items",
    shortTitle: "First menu",
    subtitle: "Add a category and a few dishes so your menu is ready to scan.",
    skippable: true,
  },
  {
    key: "staff",
    title: "Invite your team",
    shortTitle: "Invite staff",
    subtitle: "Add a manager, waiter, or kitchen account.",
    skippable: true,
  },
];

export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export function defaultHours(): DayHours[] {
  return Array.from({ length: 7 }, (_, day) => ({
    day,
    closed: false,
    open: "09:00",
    close: "22:00",
  }));
}

export function normalizeHours(hours?: DayHours[]): DayHours[] {
  if (!hours || hours.length !== 7) return defaultHours();
  const byDay = new Map<number, DayHours>();
  for (const h of hours) byDay.set(h.day, h);
  return Array.from({ length: 7 }, (_, day) => {
    const found = byDay.get(day);
    if (!found) return { day, closed: false, open: "09:00", close: "22:00" };
    return found.closed
      ? { day, closed: true }
      : { day, closed: false, open: found.open || "09:00", close: found.close || "22:00" };
  });
}

export const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: "Africa/Accra", label: "Africa / Accra (GMT)" },
  { value: "Africa/Lagos", label: "Africa / Lagos (WAT)" },
  { value: "Africa/Nairobi", label: "Africa / Nairobi (EAT)" },
  { value: "Africa/Johannesburg", label: "Africa / Johannesburg (SAST)" },
  { value: "Africa/Abidjan", label: "Africa / Abidjan (GMT)" },
  { value: "Africa/Cairo", label: "Africa / Cairo (EET)" },
  { value: "Africa/Casablanca", label: "Africa / Casablanca (WET)" },
  { value: "Europe/London", label: "Europe / London (GMT/BST)" },
  { value: "Europe/Paris", label: "Europe / Paris (CET)" },
  { value: "Europe/Berlin", label: "Europe / Berlin (CET)" },
  { value: "America/New_York", label: "America / New York (ET)" },
  { value: "America/Chicago", label: "America / Chicago (CT)" },
  { value: "America/Denver", label: "America / Denver (MT)" },
  { value: "America/Los_Angeles", label: "America / Los Angeles (PT)" },
  { value: "America/Toronto", label: "America / Toronto (ET)" },
  { value: "Asia/Dubai", label: "Asia / Dubai (GST)" },
  { value: "Asia/Singapore", label: "Asia / Singapore (SGT)" },
  { value: "Asia/Tokyo", label: "Asia / Tokyo (JST)" },
  { value: "Australia/Sydney", label: "Australia / Sydney (AEST)" },
  { value: "UTC", label: "UTC" },
];

export function detectBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz !== "Local" ? tz : "UTC";
  } catch {
    return "UTC";
  }
}

export function timezoneOptions(current?: string, detected?: string) {
  const extras: Array<{ value: string; label: string }> = [];
  for (const tz of [detected, current]) {
    if (
      tz &&
      !COMMON_TIMEZONES.some((o) => o.value === tz) &&
      !extras.some((o) => o.value === tz)
    ) {
      extras.push({ value: tz, label: tz.replace(/_/g, " ") });
    }
  }
  return [...extras, ...COMMON_TIMEZONES];
}

export function onboardingProgress(onboarding?: OnboardingState) {
  const steps = onboarding?.steps || {};
  const total = ONBOARDING_STEPS.length;
  const done = ONBOARDING_STEPS.filter((s) => steps[s.key] === "done").length;
  const touched = ONBOARDING_STEPS.filter(
    (s) => steps[s.key] === "done" || steps[s.key] === "skipped"
  ).length;
  const percent = Math.round((done / total) * 100);
  const completed = Boolean(onboarding?.completedAt);
  const next =
    ONBOARDING_STEPS.find((s) => steps[s.key] !== "done" && steps[s.key] !== "skipped") ||
    ONBOARDING_STEPS.find((s) => steps[s.key] !== "done") ||
    ONBOARDING_STEPS[0];
  return { total, done, touched, percent, completed, next, steps };
}

/** Syncs updated restaurant details into localStorage and alerts Shell/Dashboard listeners. */
export function syncCachedRestaurant(updated: Partial<RestaurantProfile>) {
  if (typeof window === "undefined") return;
  const raw = localStorage.getItem("nibbl.staff.profile");
  if (!raw) return;
  try {
    const profile = JSON.parse(raw);
    profile.restaurant = { ...profile.restaurant, ...updated };
    localStorage.setItem("nibbl.staff.profile", JSON.stringify(profile));
    window.dispatchEvent(new Event("nibbl:profile"));
  } catch {
    /* ignore */
  }
}

/** Formats a phone/WhatsApp number into a clean https://wa.me/ link. */
export function whatsappLink(raw?: string): string {
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 6 ? `https://wa.me/${digits}` : "";
}

/** Formats 24-hour "09:00" as "09:00" (clean & compact) or "Closed". */
export function formatDayRange(d: DayHours): string {
  if (d.closed) return "Closed";
  if (!d.open || !d.close) return "Closed";
  return `${d.open} – ${d.close}`;
}

/** Returns today's DayHours index (0 = Mon .. 6 = Sun) and whether the restaurant is open right now. */
export function openStatusNow(
  hours?: DayHours[],
  timezone?: string
): { todayIndex: number; isOpen: boolean; label: string } | null {
  if (!hours || hours.length !== 7) return null;
  const tz = timezone || "UTC";
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const wd = parts.find((p) => p.type === "weekday")?.value || "Mon";
    const hh = Number(parts.find((p) => p.type === "hour")?.value || "0");
    const mm = Number(parts.find((p) => p.type === "minute")?.value || "0");
    const map: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    const todayIndex = map[wd] ?? 0;
    const prevIndex = (todayIndex + 6) % 7;
    const nowMin = (hh === 24 ? 0 : hh) * 60 + mm;

    const parseMin = (t?: string) => {
      if (!t || !t.includes(":")) return -1;
      const [h, m] = t.split(":").map(Number);
      return h * 60 + m;
    };

    const today = hours.find((h) => h.day === todayIndex);
    const prev = hours.find((h) => h.day === prevIndex);

    // Check overnight carry-over from yesterday (e.g. 18:00 - 02:00).
    if (prev && !prev.closed) {
      const po = parseMin(prev.open);
      const pc = parseMin(prev.close);
      if (po >= 0 && pc >= 0 && pc < po && nowMin < pc) {
        return { todayIndex, isOpen: true, label: `Open until ${prev.close}` };
      }
    }

    if (today && !today.closed) {
      const o = parseMin(today.open);
      const c = parseMin(today.close);
      if (o >= 0 && c >= 0) {
        if (c > o && nowMin >= o && nowMin < c) {
          return { todayIndex, isOpen: true, label: `Open until ${today.close}` };
        }
        if (c < o && nowMin >= o) {
          return { todayIndex, isOpen: true, label: `Open until ${today.close}` };
        }
        if (nowMin < o) {
          return { todayIndex, isOpen: false, label: `Opens at ${today.open}` };
        }
      }
    }
    return { todayIndex, isOpen: false, label: "Closed now" };
  } catch {
    return null;
  }
}

export function cleanHost(url?: string): string {
  if (!url) return "";
  return url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}
