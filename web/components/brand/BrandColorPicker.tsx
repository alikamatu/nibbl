"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Field, Input, Segmented, useToast } from "@/components/ui";
import { IconBell, IconCheck, IconPlus } from "@/components/ui/icons";
import {
  ACCENT_SWATCHES,
  BRAND_PRESETS,
  DEFAULT_BRAND_ACCENT,
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_BRAND_SURFACE,
  PRIMARY_SWATCHES,
  buildGuestThemeVars,
  contrastRatio,
  extractLogoColors,
  normalizeHex,
  pickReadableText,
  resolveBrandTheme,
  type BrandSurface,
} from "@/lib/brandTheme";

export type BrandColorValue = {
  brandColor: string;
  brandAccent: string;
  brandSurface: BrandSurface;
};

type Props = {
  value: BrandColorValue;
  onChange: (next: BrandColorValue) => void;
  restaurantName?: string;
  description?: string;
  logoUrl?: string;
  coverUrl?: string;
};

export function BrandColorPicker({
  value,
  onChange,
  restaurantName,
  description,
  logoUrl,
  coverUrl,
}: Props) {
  const toast = useToast();
  const resolved = resolveBrandTheme(value);
  const [primaryText, setPrimaryText] = useState(resolved.primary);
  const [accentText, setAccentText] = useState(resolved.accent);
  const [matchingLogo, setMatchingLogo] = useState(false);

  useEffect(() => {
    setPrimaryText(resolved.primary);
  }, [resolved.primary]);

  useEffect(() => {
    setAccentText(resolved.accent);
  }, [resolved.accent]);

  function setPrimary(hex: string) {
    const clean = normalizeHex(hex);
    if (!clean) return;
    onChange({
      brandColor: clean,
      brandAccent: resolved.accent,
      brandSurface: resolved.surface,
    });
  }

  function setAccent(hex: string) {
    const clean = normalizeHex(hex);
    if (!clean) return;
    onChange({
      brandColor: resolved.primary,
      brandAccent: clean,
      brandSurface: resolved.surface,
    });
  }

  function setSurface(surface: BrandSurface) {
    onChange({
      brandColor: resolved.primary,
      brandAccent: resolved.accent,
      brandSurface: surface,
    });
  }

  function applyPreset(primary: string, accent: string, surface: BrandSurface) {
    onChange({ brandColor: primary, brandAccent: accent, brandSurface: surface });
  }

  function resetDefaults() {
    onChange({
      brandColor: DEFAULT_BRAND_PRIMARY,
      brandAccent: DEFAULT_BRAND_ACCENT,
      brandSurface: DEFAULT_BRAND_SURFACE,
    });
  }

  async function matchFromLogo() {
    if (!logoUrl) return;
    setMatchingLogo(true);
    try {
      const picked = await extractLogoColors(logoUrl);
      if (!picked) {
        toast.info("Could not read colors from this logo. Pick a preset or hex color instead.");
        return;
      }
      onChange({
        brandColor: picked.primary,
        brandAccent: picked.accent,
        brandSurface: resolved.surface,
      });
      toast.success("Matched colors from your logo.");
    } finally {
      setMatchingLogo(false);
    }
  }

  const primaryFg = pickReadableText(resolved.primary);
  const lightPrimaryNote = primaryFg === "#0B1F33";
  const pageBg =
    resolved.surface === "dark" ? "#0E141B" : resolved.surface === "warm" ? "#FAF7F2" : "#F6F8FB";
  const lowSurfaceContrast = contrastRatio(resolved.primary, pageBg) < 3;
  const previewVars = buildGuestThemeVars({
    brandColor: resolved.primary,
    brandAccent: resolved.accent,
    brandSurface: resolved.surface,
  });
  const previewName = (restaurantName || "").trim() || "Your Restaurant";
  const previewDesc = (description || "").trim() || "Fresh plates · Dine-in QR ordering";

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="u-label">Order page colors</p>
          <p className="u-hint">
            Applied to your guest menu, dish options, shared cart, and checkout.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {logoUrl ? (
            <Button
              type="button"
              size="sm"
              variant="soft"
              loading={matchingLogo}
              onClick={matchFromLogo}
            >
              Match from logo
            </Button>
          ) : null}
          {!resolved.isDefault ? (
            <Button type="button" size="sm" variant="ghost" onClick={resetDefaults}>
              Reset default
            </Button>
          ) : null}
        </div>
      </div>

      {/* Live WYSIWYG guest order page preview */}
      <div
        className="overflow-hidden rounded-[24px] border border-[rgba(11,31,51,0.08)] shadow-[var(--ui-shadow-1)]"
        style={previewVars}
      >
        <div
          className="transition-colors duration-200"
          style={{
            background: "var(--guest-bg)",
            color: "var(--guest-ink)",
          }}
        >
          {/* Mini top bar */}
          <div
            className="flex items-center justify-between gap-2 px-4 py-2.5"
            style={{ borderBottom: "1px solid var(--guest-line)" }}
          >
            <div className="flex min-w-0 items-center gap-2">
              {logoUrl ? (
                <img src={logoUrl} alt="" className="h-6 w-6 shrink-0 rounded-[7px] object-cover" />
              ) : (
                <span
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-[7px] font-heading text-xs font-bold"
                  style={{
                    background: "var(--brand-primary)",
                    color: "var(--brand-primary-fg)",
                  }}
                >
                  {previewName.charAt(0).toUpperCase()}
                </span>
              )}
              <span className="truncate text-[13px] font-semibold">{previewName}</span>
            </div>
            <span
              className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
              style={{
                background: "var(--brand-primary-soft)",
                color: "var(--brand-primary-text)",
              }}
            >
              Table 1
            </span>
          </div>

          {/* Optional cover banner */}
          {coverUrl ? (
            <div className="h-16 w-full overflow-hidden">
              <img src={coverUrl} alt="" className="h-full w-full object-cover" />
            </div>
          ) : null}

          <div className="grid gap-3 p-4">
            {/* Welcome block */}
            <div>
              <p
                className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em]"
                style={{ color: "var(--brand-primary-text)" }}
              >
                Table 1 · Live menu preview
              </p>
              <p className="mt-0.5 truncate font-heading text-[20px] font-bold leading-tight tracking-tight">
                Welcome to {previewName}.
              </p>
              <p className="truncate text-[12px]" style={{ color: "var(--guest-slate)" }}>
                {previewDesc}
              </p>
            </div>

            {/* Category pills */}
            <div className="flex items-center gap-1.5 overflow-hidden">
              <span
                className="rounded-full px-3 py-1 text-[12px] font-semibold"
                style={{
                  background: "var(--brand-primary)",
                  color: "var(--brand-primary-fg)",
                }}
              >
                Popular
              </span>
              {["Mains", "Grills", "Drinks"].map((c) => (
                <span
                  key={c}
                  className="rounded-full px-3 py-1 text-[12px] font-medium"
                  style={{
                    background: "var(--guest-card)",
                    color: "var(--guest-slate)",
                    border: "1px solid var(--guest-line)",
                  }}
                >
                  {c}
                </span>
              ))}
            </div>

            {/* Sample dish card */}
            <div
              className="flex items-center gap-3 rounded-[18px] p-2.5"
              style={{
                background: "var(--guest-card)",
                boxShadow: "var(--ui-shadow-1)",
              }}
            >
              <div
                className="h-12 w-12 shrink-0 rounded-[12px]"
                style={{ background: "var(--guest-thumb)" }}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-heading text-[14px] font-bold leading-snug">
                  Signature House Plate
                </p>
                <p className="truncate text-[11px]" style={{ color: "var(--guest-slate)" }}>
                  Served hot · Choose your flavor
                </p>
              </div>
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full"
                style={{
                  background: "var(--brand-primary)",
                  color: "var(--brand-primary-fg)",
                  boxShadow: "var(--brand-primary-shadow)",
                }}
                aria-hidden="true"
              >
                <IconPlus size={15} strokeWidth={2.4} />
              </span>
            </div>

            {/* Accent highlight card ("The usual" / reward card) */}
            <div
              className="flex items-center justify-between gap-3 rounded-[18px] px-3.5 py-2.5"
              style={{
                background: "var(--brand-accent)",
                color: "var(--brand-accent-fg)",
              }}
            >
              <div className="min-w-0">
                <p
                  className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em]"
                  style={{ color: "var(--brand-card-kicker)" }}
                >
                  The usual
                </p>
                <p
                  className="truncate text-[12px] font-medium"
                  style={{ color: "var(--brand-accent-fg)" }}
                >
                  1× Signature House Plate
                </p>
              </div>
              <span
                className="shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold"
                style={{
                  background: "var(--brand-card-cta-bg)",
                  color: "var(--brand-card-cta-fg)",
                }}
              >
                Add
              </span>
            </div>
          </div>

          {/* Sticky bar preview */}
          <div
            className="flex items-center gap-2 px-4 py-2.5"
            style={{ borderTop: "1px solid var(--guest-line)" }}
          >
            <span
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold"
              style={{
                background: "var(--ui-fill)",
                color: "var(--guest-ink)",
              }}
            >
              <IconBell size={14} />
              Call
            </span>
            <span
              className="inline-flex h-9 flex-[1.5] items-center justify-center gap-2 rounded-full text-[12px] font-semibold"
              style={{
                background: "var(--brand-primary)",
                color: "var(--brand-primary-fg)",
                boxShadow: "var(--brand-primary-shadow)",
              }}
            >
              <span>View order</span>
              <span
                className="grid h-5 min-w-5 place-items-center rounded-full px-1.5 font-mono text-[11px] font-bold"
                style={{
                  background: "var(--brand-primary-fg)",
                  color: "var(--brand-primary)",
                }}
              >
                2
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* Curated restaurant palettes */}
      <div className="grid gap-2">
        <p className="text-[13px] font-semibold text-midnight">Quick palettes</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {BRAND_PRESETS.map((p) => {
            const active =
              resolved.primary === p.primary &&
              resolved.accent === p.accent &&
              resolved.surface === p.surface;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.primary, p.accent, p.surface)}
                className={`flex items-center gap-2 rounded-[14px] border px-3 py-2 text-left transition ${
                  active
                    ? "border-midnight bg-[rgba(11,31,51,0.06)] shadow-[0_0_0_1px_#0b1f33]"
                    : "border-[rgba(11,31,51,0.09)] bg-white hover:border-[rgba(11,31,51,0.22)]"
                }`}
              >
                <span className="flex shrink-0 -space-x-1.5" aria-hidden="true">
                  <span
                    className="h-5 w-5 rounded-full ring-2 ring-white"
                    style={{ background: p.primary }}
                  />
                  <span
                    className="h-5 w-5 rounded-full ring-2 ring-white"
                    style={{ background: p.accent }}
                  />
                </span>
                <span className="min-w-0 truncate text-[12px] font-semibold text-midnight">
                  {p.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom primary + accent controls */}
      <div className="grid gap-4 sm:grid-cols-2">
        <ColorControl
          label="Primary color"
          hint="Buttons, active categories, and + add buttons."
          hex={resolved.primary}
          text={primaryText}
          swatches={PRIMARY_SWATCHES}
          onTextChange={(raw) => {
            setPrimaryText(raw);
            const clean = normalizeHex(raw);
            if (clean) setPrimary(clean);
          }}
          onBlur={() => setPrimaryText(resolved.primary)}
          onPick={setPrimary}
          badge={
            lightPrimaryNote ? (
              <Badge tone="amber">Dark button text</Badge>
            ) : lowSurfaceContrast ? (
              <Badge tone="blue">Auto-adjusted labels</Badge>
            ) : undefined
          }
        />
        <ColorControl
          label="Accent color"
          hint="Highlight cards (The usual) and secondary actions."
          hex={resolved.accent}
          text={accentText}
          swatches={ACCENT_SWATCHES}
          onTextChange={(raw) => {
            setAccentText(raw);
            const clean = normalizeHex(raw);
            if (clean) setAccent(clean);
          }}
          onBlur={() => setAccentText(resolved.accent)}
          onPick={setAccent}
        />
      </div>

      {/* Menu background tone */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[rgba(11,31,51,0.06)] pt-4">
        <div>
          <p className="text-[14px] font-semibold text-midnight">Menu background</p>
          <p className="text-[12px] text-slate">Choose the canvas tone behind your dishes.</p>
        </div>
        <Segmented
          label="Menu background style"
          size="sm"
          value={resolved.surface}
          onChange={setSurface}
          options={[
            { value: "light", label: "Crisp light" },
            { value: "warm", label: "Warm paper" },
            { value: "dark", label: "Dark lounge" },
          ]}
        />
      </div>
    </div>
  );
}

function ColorControl({
  label,
  hint,
  hex,
  text,
  swatches,
  onTextChange,
  onBlur,
  onPick,
  badge,
}: {
  label: string;
  hint: string;
  hex: string;
  text: string;
  swatches: string[];
  onTextChange: (raw: string) => void;
  onBlur: () => void;
  onPick: (hex: string) => void;
  badge?: React.ReactNode;
}) {
  return (
    <Field label={label} hint={hint} aside={badge}>
      <div className="grid gap-2.5">
        <div className="flex items-center gap-2">
          <label
            className="relative grid h-11 w-11 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-[14px] border border-[rgba(11,31,51,0.14)] shadow-inner"
            style={{ background: hex }}
            title={`Pick ${label.toLowerCase()}`}
          >
            <input
              type="color"
              value={hex}
              onChange={(e) => onPick(e.target.value)}
              aria-label={`Pick ${label.toLowerCase()}`}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
          <Input
            value={text}
            onChange={(e) => onTextChange(e.target.value.toUpperCase())}
            onBlur={onBlur}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            wrapClassName="flex-1"
            className="font-mono uppercase"
            placeholder="#2E5BFF"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {swatches.map((s) => {
            const active = hex === s;
            const fg = pickReadableText(s);
            return (
              <button
                key={s}
                type="button"
                onClick={() => onPick(s)}
                aria-label={`Set ${label.toLowerCase()} to ${s}`}
                className={`grid h-7 w-7 place-items-center rounded-full border transition hover:scale-110 ${
                  active ? "border-midnight ring-2 ring-midnight/30" : "border-black/10"
                }`}
                style={{ background: s, color: fg }}
              >
                {active ? <IconCheck size={13} strokeWidth={2.6} /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </Field>
  );
}
