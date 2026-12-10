import type { CSSProperties } from "react";

export type BrandSurface = "light" | "warm" | "dark";

export type BrandThemeInput = {
  brandColor?: string;
  brandAccent?: string;
  brandSurface?: BrandSurface | string;
};

export type BrandPreset = {
  id: string;
  name: string;
  primary: string;
  accent: string;
  surface: BrandSurface;
};

export const DEFAULT_BRAND_PRIMARY = "#2E5BFF";
export const DEFAULT_BRAND_ACCENT = "#0B1F33";
export const DEFAULT_BRAND_SURFACE: BrandSurface = "light";

export const BRAND_PRESETS: BrandPreset[] = [
  { id: "nibbl", name: "Nibbl Clean", primary: "#2E5BFF", accent: "#0B1F33", surface: "light" },
  {
    id: "terracotta",
    name: "Terracotta Grill",
    primary: "#C84B31",
    accent: "#2D1E17",
    surface: "warm",
  },
  { id: "olive", name: "Olive & Oak", primary: "#2F6F4E", accent: "#1E2F23", surface: "warm" },
  {
    id: "midnight-gold",
    name: "Midnight Gold",
    primary: "#E5A524",
    accent: "#1C2430",
    surface: "dark",
  },
  { id: "berry", name: "Berry Bistro", primary: "#B02558", accent: "#2A1221", surface: "light" },
  {
    id: "espresso",
    name: "Espresso & Cream",
    primary: "#8A4F2B",
    accent: "#261A14",
    surface: "warm",
  },
  { id: "ocean", name: "Coastal Teal", primary: "#0F766E", accent: "#0B2530", surface: "light" },
  { id: "lounge", name: "Velvet Lounge", primary: "#E05A47", accent: "#221C35", surface: "dark" },
];

export const PRIMARY_SWATCHES = [
  "#2E5BFF",
  "#C84B31",
  "#2F6F4E",
  "#D97706",
  "#B02558",
  "#0F766E",
  "#7C3AED",
  "#111827",
];

export const ACCENT_SWATCHES = [
  "#0B1F33",
  "#2D1E17",
  "#1E2F23",
  "#2A1221",
  "#1C2430",
  "#3B2F2F",
  "#1E3A5F",
  "#312E81",
];

const HEX_RE = /^#?[0-9A-Fa-f]{6}$/;

export function normalizeHex(raw?: string): string {
  const v = (raw || "").trim();
  if (!v || !HEX_RE.test(v)) return "";
  return "#" + v.replace(/^#/, "").toUpperCase();
}

export function normalizeSurface(raw?: string): BrandSurface {
  const v = (raw || "").trim().toLowerCase();
  if (v === "warm" || v === "dark") return v;
  return "light";
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (normalizeHex(hex) || DEFAULT_BRAND_PRIMARY).slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

/** WCAG 2.1 relative luminance in [0, 1]. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio in [1, 21]. */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

/** Picks white or Nibbl Midnight for maximum readability on a colored surface. */
export function pickReadableText(bgHex: string): "#FFFFFF" | "#0B1F33" {
  const onWhite = contrastRatio(bgHex, "#FFFFFF");
  const onInk = contrastRatio(bgHex, "#0B1F33");
  return onWhite >= onInk ? "#FFFFFF" : "#0B1F33";
}

/** Mixes hex toward target (#000000 or #FFFFFF) by t in [0, 1]. */
export function mixHex(hex: string, target: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(hex);
  const [r2, g2, b2] = hexToRgb(target);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

export function alphaHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Ensures a brand color used for text labels/links meets WCAG AA against the page background
 * by gently deepening on light/warm surfaces or brightening on dark surfaces.
 */
export function ensureReadableOnSurface(
  hex: string,
  surface: BrandSurface,
  minRatio = 4.5
): string {
  const bg = surface === "dark" ? "#161F2C" : surface === "warm" ? "#FAF7F2" : "#F6F8FB";
  if (contrastRatio(hex, bg) >= minRatio) return hex;
  const target = surface === "dark" ? "#FFFFFF" : "#0B1F33";
  for (let step = 1; step <= 14; step++) {
    const candidate = mixHex(hex, target, step / 16);
    if (contrastRatio(candidate, bg) >= minRatio) return candidate;
  }
  return target;
}

export function resolveBrandTheme(input?: BrandThemeInput | null) {
  const primary = normalizeHex(input?.brandColor) || DEFAULT_BRAND_PRIMARY;
  const accent = normalizeHex(input?.brandAccent) || DEFAULT_BRAND_ACCENT;
  const surface = normalizeSurface(input?.brandSurface);
  const isDefault =
    primary === DEFAULT_BRAND_PRIMARY &&
    accent === DEFAULT_BRAND_ACCENT &&
    surface === DEFAULT_BRAND_SURFACE;
  return { primary, accent, surface, isDefault };
}

/**
 * Builds scoped CSS custom properties for `.guest` so every ordering screen,
 * shared UI control, and the live preview stay in perfect sync.
 */
export function buildGuestThemeVars(input?: BrandThemeInput | null): CSSProperties {
  const { primary, accent, surface } = resolveBrandTheme(input);
  const primaryFg = pickReadableText(primary);
  const accentFg = pickReadableText(accent);
  const primaryHover =
    relativeLuminance(primary) < 0.08
      ? mixHex(primary, "#FFFFFF", 0.14)
      : mixHex(primary, "#000000", 0.12);
  const accentHover =
    relativeLuminance(accent) < 0.08
      ? mixHex(accent, "#FFFFFF", 0.14)
      : mixHex(accent, "#000000", 0.12);
  const primaryText = ensureReadableOnSurface(primary, surface, 4.5);

  // Choose an accessible highlight inside the "The usual" card (background = accent)
  const cardCtaBg =
    contrastRatio(primary, accent) >= 3.2
      ? primary
      : accentFg === "#FFFFFF"
        ? "#FFFFFF"
        : "#0B1F33";
  const cardCtaFg = pickReadableText(cardCtaBg);
  const cardKicker =
    contrastRatio(primary, accent) >= 3.8
      ? primary
      : accentFg === "#FFFFFF"
        ? mixHex(primary, "#FFFFFF", 0.65)
        : mixHex(primary, "#0B1F33", 0.55);

  const vars: Record<string, string> = {
    "--brand-primary": primary,
    "--brand-primary-hover": primaryHover,
    "--brand-primary-fg": primaryFg,
    "--brand-primary-text": primaryText,
    "--brand-primary-soft": alphaHex(primary, surface === "dark" ? 0.22 : 0.11),
    "--brand-primary-ring": `0 0 0 2px ${primary}, 0 0 0 6px ${alphaHex(primary, 0.22)}`,
    "--brand-primary-shadow": `0 14px 30px -16px ${alphaHex(primary, 0.8)}`,
    "--brand-accent": accent,
    "--brand-accent-hover": accentHover,
    "--brand-accent-fg": accentFg,
    "--brand-accent-muted":
      accentFg === "#FFFFFF" ? "rgba(255, 255, 255, 0.68)" : "rgba(11, 31, 51, 0.68)",
    "--brand-accent-soft": alphaHex(accent, surface === "dark" ? 0.26 : 0.1),
    "--brand-card-cta-bg": cardCtaBg,
    "--brand-card-cta-fg": cardCtaFg,
    "--brand-card-kicker": cardKicker,
    "--ui-blue": primary,
    "--ui-ring": `0 0 0 2px ${primary}, 0 0 0 6px ${alphaHex(primary, 0.22)}`,
  };

  if (surface === "warm") {
    vars["--guest-outer"] = "#F1EAE0";
    vars["--guest-bg"] = "#FAF7F2";
    vars["--guest-card"] = "#FFFFFF";
    vars["--guest-thumb"] = "#EFE8DD";
    vars["--guest-ink"] = "#1B1612";
    vars["--guest-slate"] = "#665B51";
    vars["--guest-line"] = "rgba(27, 22, 18, 0.08)";
    vars["--ui-ink"] = "#1B1612";
    vars["--ui-paper"] = "#FAF7F2";
    vars["--ui-slate"] = "#665B51";
    vars["--ui-fill"] = "rgba(27, 22, 18, 0.055)";
    vars["--ui-fill-2"] = "rgba(27, 22, 18, 0.095)";
  } else if (surface === "dark") {
    vars["--guest-outer"] = "#090D13";
    vars["--guest-bg"] = "#0E141B";
    vars["--guest-card"] = "#161F2C";
    vars["--guest-thumb"] = "#1E293B";
    vars["--guest-ink"] = "#F4F7FB";
    vars["--guest-slate"] = "#9FB0C4";
    vars["--guest-line"] = "rgba(255, 255, 255, 0.09)";
    vars["--ui-ink"] = "#F4F7FB";
    vars["--ui-paper"] = "#0E141B";
    vars["--ui-slate"] = "#9FB0C4";
    vars["--ui-faint"] = "#73869C";
    vars["--ui-mist"] = "rgba(255, 255, 255, 0.14)";
    vars["--ui-fill"] = "rgba(255, 255, 255, 0.08)";
    vars["--ui-fill-2"] = "rgba(255, 255, 255, 0.14)";
    vars["--ui-shadow-1"] = "0 1px 2px rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(255, 255, 255, 0.06)";
    vars["--ui-shadow-2"] =
      "0 12px 32px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.1)";
  } else {
    vars["--guest-outer"] = "#EEF2F7";
    vars["--guest-bg"] = "#F6F8FB";
    vars["--guest-card"] = "#FFFFFF";
    vars["--guest-thumb"] = "#EEF2F7";
    vars["--guest-ink"] = "#0B1F33";
    vars["--guest-slate"] = "#5B6B7F";
    vars["--guest-line"] = "rgba(11, 31, 51, 0.06)";
  }

  return vars as CSSProperties;
}

/**
 * Extracts a primary and accent brand color from an uploaded restaurant logo using
 * an offscreen canvas. Gracefully returns null if the image can't be read.
 */
export async function extractLogoColors(
  src: string
): Promise<{ primary: string; accent: string } | null> {
  if (typeof window === "undefined" || !src) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not load logo"));
      el.src = src;
    });
    const size = 48;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    type Bucket = { r: number; g: number; b: number; weight: number; count: number };
    const buckets = new Map<string, Bucket>();

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      // Skip near-white background pixels
      if (min > 235) continue;
      const sat = max === 0 ? 0 : (max - min) / max;
      // Quantize into 24-step buckets so similar shades group cleanly
      const key = `${r >> 4},${g >> 4},${b >> 4}`;
      const existing = buckets.get(key);
      // Favor colorful brand tones over neutral grays for primary selection
      const score = 1 + sat * 3.5;
      if (existing) {
        existing.r += r;
        existing.g += g;
        existing.b += b;
        existing.weight += score;
        existing.count += 1;
      } else {
        buckets.set(key, { r, g, b, weight: score, count: 1 });
      }
    }

    const sorted = Array.from(buckets.values())
      .filter((b) => b.count >= 4)
      .sort((a, b) => b.weight - a.weight);

    if (sorted.length === 0) return null;

    const toHex = (b: Bucket) => rgbToHex(b.r / b.count, b.g / b.count, b.b / b.count);
    const primary = toHex(sorted[0]);

    // Find a visually distinct secondary/darker shade for the accent
    const [pr, pg, pb] = hexToRgb(primary);
    let accent = "";
    for (let i = 1; i < sorted.length; i++) {
      const cand = toHex(sorted[i]);
      const [cr, cg, cb] = hexToRgb(cand);
      const dist = Math.hypot(pr - cr, pg - cg, pb - cb);
      if (dist >= 70 && relativeLuminance(cand) < 0.55) {
        accent = cand;
        break;
      }
    }
    if (!accent) {
      // Derive a deep companion tone from the primary
      accent = mixHex(primary, "#0B1F33", 0.68);
    }
    return { primary, accent };
  } catch {
    return null;
  }
}
