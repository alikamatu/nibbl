"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { BrandColorPicker } from "@/components/brand/BrandColorPicker";
import { CoverUpload } from "@/components/brand/CoverUpload";
import { HoursEditor } from "@/components/brand/HoursEditor";
import { LogoCropper, type LogoCropperHandle } from "@/components/brand/LogoCropper";
import { BillingCard } from "@/components/settings/BillingCard";
import { PayoutsCard } from "@/components/settings/PayoutsCard";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  Select,
  Skeleton,
  Switch,
  useToast,
} from "@/components/ui";
import { IconChevronRight } from "@/components/ui/icons";
import { resolveBrandTheme } from "@/lib/brandTheme";
import {
  detectBrowserTimezone,
  normalizeHours,
  onboardingProgress,
  syncCachedRestaurant,
  timezoneOptions,
  type DayHours,
  type RestaurantProfile,
} from "@/lib/profile";

const currencies = [
  ["GHS", "Ghanaian cedi"],
  ["NGN", "Nigerian naira"],
  ["KES", "Kenyan shilling"],
  ["ZAR", "South African rand"],
  ["XOF", "West African CFA franc"],
  ["USD", "US dollar"],
  ["EUR", "Euro"],
  ["GBP", "British pound"],
];

/** Basis points as a percent string: 1250 → "12.5". */
const pct = (bps: number) => String(Math.round(bps || 0) / 100);
const toBps = (s: string) => Math.round(Number((s || "0").replace(",", ".")) * 100);

export default function SettingsPage() {
  const toast = useToast();
  const [rest, setRest] = useState<RestaurantProfile | null>(null);
  const [saved, setSaved] = useState<RestaurantProfile | null>(null);
  const [hours, setHours] = useState<DayHours[]>(() => normalizeHours());
  const [savedHours, setSavedHours] = useState<DayHours[]>(() => normalizeHours());
  const [service, setService] = useState("");
  const [tax, setTax] = useState("");
  const [errs, setErrs] = useState<{ name?: string; service?: string; tax?: string }>({});
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [detectedTz, setDetectedTz] = useState("UTC");
  const [logoPending, setLogoPending] = useState(false);
  const logoRef = useRef<LogoCropperHandle>(null);

  function reloadRestaurant() {
    staffApi<RestaurantProfile>("/api/settings")
      .then((r) => {
        const h = normalizeHours(r.hours);
        setRest(r);
        setSaved(r);
        setHours(h);
        setSavedHours(h);
        setService(pct(r.serviceChargeBps));
        setTax(pct(r.taxBps));
        syncCachedRestaurant(r);
      })
      .catch((e) => setLoadErr(errText(e)));
  }

  useEffect(() => {
    setDetectedTz(detectBrowserTimezone());
    reloadRestaurant();
  }, []);

  const tzOpts = useMemo(
    () => timezoneOptions(rest?.timezone, detectedTz),
    [rest?.timezone, detectedTz]
  );

  if (loadErr)
    return (
      <>
        <PageHeader title="Settings" />
        <Alert tone="error">{loadErr}</Alert>
      </>
    );
  if (!rest)
    return (
      <>
        <PageHeader title="Settings" />
        <Skeleton className="h-[520px] rounded-[24px]" />
      </>
    );

  const currencyOptions = currencies.some(([c]) => c === rest.currency)
    ? currencies
    : [[rest.currency, rest.currency], ...currencies];
  const dirty =
    logoPending ||
    JSON.stringify(saved) !== JSON.stringify(rest) ||
    JSON.stringify(savedHours) !== JSON.stringify(hours) ||
    service !== pct(saved?.serviceChargeBps || 0) ||
    tax !== pct(saved?.taxBps || 0);

  function onBrandUpdated(updated: RestaurantProfile) {
    setRest((prev) =>
      prev ? { ...prev, logoUrl: updated.logoUrl, coverUrl: updated.coverUrl } : updated
    );
    setSaved((prev) =>
      prev ? { ...prev, logoUrl: updated.logoUrl, coverUrl: updated.coverUrl } : updated
    );
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!rest) return;
    const next: typeof errs = {};
    const s = toBps(service || "0");
    const t = toBps(tax || "0");
    if (!rest.name.trim()) next.name = "Your restaurant needs a name.";
    if (!Number.isFinite(s) || s < 0 || s > 5000) next.service = "Use a percent from 0 to 50.";
    if (!Number.isFinite(t) || t < 0 || t > 5000) next.tax = "Use a percent from 0 to 50.";
    setErrs(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      if (logoRef.current?.hasPending()) {
        await logoRef.current.savePending();
      }
      // Save profile fields with full server validation & URL normalisation.
      const profiled = await staffApi<RestaurantProfile>("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name: rest.name,
          description: rest.description || "",
          brandColor: rest.brandColor || "",
          brandAccent: rest.brandAccent || "",
          brandSurface: rest.brandSurface || "",
          phone: rest.phone || "",
          whatsapp: rest.whatsapp || "",
          contactEmail: rest.contactEmail || "",
          address: rest.address || "",
          website: rest.website || "",
          mapsUrl: rest.mapsUrl || "",
          googleReviewUrl: rest.googleReviewUrl || "",
          socials: {
            instagram: rest.socials?.instagram || "",
            facebook: rest.socials?.facebook || "",
            tiktok: rest.socials?.tiktok || "",
            x: rest.socials?.x || "",
          },
          hours,
          timezone: rest.timezone || "UTC",
          serviceChargeBps: s,
          taxBps: t,
          taxLabel: rest.taxLabel || "Tax",
        }),
      });
      // Save currency & receipt QR settings on top of the normalized profile.
      const updated = await staffApi<RestaurantProfile>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({
          ...profiled,
          currency: rest.currency,
          receiptQr: rest.receiptQr,
        }),
      });
      const nextHours = normalizeHours(updated.hours);
      setRest(updated);
      setSaved(updated);
      setHours(nextHours);
      setSavedHours(nextHours);
      setService(pct(updated.serviceChargeBps));
      setTax(pct(updated.taxBps));
      syncCachedRestaurant(updated);
      toast.success("Settings saved.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const prog = onboardingProgress(rest.onboarding);

  return (
    <>
      <PageHeader
        title="Settings"
        description="Your brand, contact details, opening hours, and what's added to every bill."
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <div className="grid gap-6">
          <BillingCard onPlanChanged={reloadRestaurant} />
          <PayoutsCard />
          <form onSubmit={save} className="grid gap-6" noValidate>
            <section className="u-surface u-surface-pad grid gap-5">
              <h2 className="dash-section-title">Brand</h2>
              <LogoCropper
                ref={logoRef}
                logoUrl={rest.logoUrl}
                restaurantName={rest.name}
                onChange={onBrandUpdated}
                onPendingChange={setLogoPending}
              />
              <Field label="Name" error={errs.name}>
                <Input
                  value={rest.name}
                  onChange={(e) => setRest({ ...rest, name: e.target.value })}
                  maxLength={80}
                  autoComplete="organization"
                />
              </Field>
              <Field
                label="Short description"
                optional
                hint="One line shown under your name on the guest menu, such as “Ghanaian grill · Osu”."
              >
                <Input
                  value={rest.description || ""}
                  onChange={(e) => setRest({ ...rest, description: e.target.value })}
                  maxLength={140}
                  placeholder="Ghanaian grill · Osu"
                />
              </Field>
              <div className="grid gap-2">
                <p className="u-label">Cover photo</p>
                <CoverUpload
                  coverUrl={rest.coverUrl}
                  logoUrl={rest.logoUrl}
                  restaurantName={rest.name}
                  description={rest.description}
                  onChange={onBrandUpdated}
                />
              </div>
              <div className="border-t border-[rgba(11,31,51,0.06)] pt-5">
                <BrandColorPicker
                  value={{
                    brandColor: resolveBrandTheme(rest).primary,
                    brandAccent: resolveBrandTheme(rest).accent,
                    brandSurface: resolveBrandTheme(rest).surface,
                  }}
                  onChange={(next) =>
                    setRest({
                      ...rest,
                      brandColor: next.brandColor,
                      brandAccent: next.brandAccent,
                      brandSurface: next.brandSurface,
                    })
                  }
                  restaurantName={rest.name}
                  description={rest.description}
                  logoUrl={rest.logoUrl}
                  coverUrl={rest.coverUrl}
                />
              </div>
            </section>

            <section className="u-surface u-surface-pad grid gap-5">
              <h2 className="dash-section-title">Contact</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Main phone" optional hint="Printed on receipts and PDFs.">
                  <Input
                    type="tel"
                    inputMode="tel"
                    value={rest.phone || ""}
                    onChange={(e) => setRest({ ...rest, phone: e.target.value })}
                    placeholder="+233 24 000 0000"
                    autoComplete="tel"
                  />
                </Field>
                <Field
                  label="WhatsApp for guests"
                  optional
                  hint="Separate from main phone, linked in menu footer."
                >
                  <Input
                    type="tel"
                    inputMode="tel"
                    value={rest.whatsapp || ""}
                    onChange={(e) => setRest({ ...rest, whatsapp: e.target.value })}
                    placeholder="+233 20 000 0000"
                  />
                </Field>
              </div>
              <Field label="Public contact email" optional>
                <Input
                  type="email"
                  inputMode="email"
                  value={rest.contactEmail || ""}
                  onChange={(e) => setRest({ ...rest, contactEmail: e.target.value })}
                  placeholder="hello@restaurant.com"
                  autoCapitalize="none"
                />
              </Field>
              <Field label="Address" optional>
                <Input
                  value={rest.address || ""}
                  onChange={(e) => setRest({ ...rest, address: e.target.value })}
                  maxLength={200}
                  autoComplete="street-address"
                />
              </Field>
            </section>

            <section className="u-surface u-surface-pad grid gap-5">
              <h2 className="dash-section-title">Online &amp; Google links</h2>
              <Field label="Website" optional>
                <Input
                  type="url"
                  inputMode="url"
                  value={rest.website || ""}
                  onChange={(e) => setRest({ ...rest, website: e.target.value })}
                  placeholder="oliveandoak.com"
                  autoCapitalize="none"
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Instagram" optional>
                  <Input
                    value={rest.socials?.instagram || ""}
                    onChange={(e) =>
                      setRest({ ...rest, socials: { ...rest.socials, instagram: e.target.value } })
                    }
                    placeholder="@oliveandoak"
                    autoCapitalize="none"
                  />
                </Field>
                <Field label="Facebook" optional>
                  <Input
                    value={rest.socials?.facebook || ""}
                    onChange={(e) =>
                      setRest({ ...rest, socials: { ...rest.socials, facebook: e.target.value } })
                    }
                    placeholder="oliveandoak"
                    autoCapitalize="none"
                  />
                </Field>
                <Field label="TikTok" optional>
                  <Input
                    value={rest.socials?.tiktok || ""}
                    onChange={(e) =>
                      setRest({ ...rest, socials: { ...rest.socials, tiktok: e.target.value } })
                    }
                    placeholder="@oliveandoak"
                    autoCapitalize="none"
                  />
                </Field>
                <Field label="X (Twitter)" optional>
                  <Input
                    value={rest.socials?.x || ""}
                    onChange={(e) =>
                      setRest({ ...rest, socials: { ...rest.socials, x: e.target.value } })
                    }
                    placeholder="@oliveandoak"
                    autoCapitalize="none"
                  />
                </Field>
              </div>
              <Field label="Google Maps link" optional>
                <Input
                  type="url"
                  inputMode="url"
                  value={rest.mapsUrl || ""}
                  onChange={(e) => setRest({ ...rest, mapsUrl: e.target.value })}
                  placeholder="https://maps.google.com/?q=…"
                  autoCapitalize="none"
                />
              </Field>
              <Field
                label="Google review link"
                optional
                hint="Happy guests are offered this after they rate their visit."
              >
                <Input
                  type="url"
                  inputMode="url"
                  value={rest.googleReviewUrl || ""}
                  onChange={(e) => setRest({ ...rest, googleReviewUrl: e.target.value })}
                  placeholder="https://g.page/r/…"
                  autoCapitalize="none"
                />
              </Field>
            </section>

            <section className="u-surface u-surface-pad grid gap-5">
              <h2 className="dash-section-title">Opening hours &amp; timezone</h2>
              <Field
                label="Timezone"
                hint="Used for order timestamps, reports, opening hours, and quiet hours."
              >
                <Select
                  value={rest.timezone || "UTC"}
                  onChange={(timezone) => setRest({ ...rest, timezone })}
                  options={tzOpts}
                  sheetTitle="Timezone"
                />
              </Field>
              <HoursEditor value={hours} onChange={setHours} />
            </section>

            <section className="u-surface u-surface-pad grid gap-5">
              <h2 className="dash-section-title">Bills and receipts</h2>
              <Field label="Currency" hint="Used for prices, bills and receipts.">
                <Select
                  value={rest.currency}
                  onChange={(currency) => setRest({ ...rest, currency })}
                  options={currencyOptions.map(([value, name]) => ({
                    value,
                    label: `${name} (${value})`,
                  }))}
                  sheetTitle="Currency"
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Service charge" error={errs.service}>
                  <Input
                    inputMode="decimal"
                    prefix="%"
                    value={service}
                    onChange={(e) => setService(e.target.value.replace(/[^\d.,]/g, ""))}
                    maxLength={5}
                  />
                </Field>
                <Field label="Tax name">
                  <Input
                    value={rest.taxLabel || ""}
                    onChange={(e) => setRest({ ...rest, taxLabel: e.target.value })}
                    placeholder="VAT"
                    maxLength={20}
                  />
                </Field>
                <Field label="Tax rate" error={errs.tax}>
                  <Input
                    inputMode="decimal"
                    prefix="%"
                    value={tax}
                    onChange={(e) => setTax(e.target.value.replace(/[^\d.,]/g, ""))}
                    maxLength={5}
                  />
                </Field>
              </div>
              <Switch
                card
                label="Verification QR on receipts"
                description="Anyone can scan it to check a receipt is genuine."
                checked={rest.receiptQr}
                onChange={(receiptQr) => setRest({ ...rest, receiptQr })}
              />
            </section>

            <div
              className={
                dirty ? "u-enter sticky bottom-[calc(80px+var(--safe-b))] z-10 lg:bottom-6" : ""
              }
            >
              <Button
                type="submit"
                size="lg"
                loading={busy}
                disabled={!dirty}
                className={`w-full sm:w-auto sm:min-w-[200px] ${dirty ? "shadow-[0_20px_50px_-20px_rgba(11,31,51,0.5)]" : ""}`}
              >
                {dirty ? "Save changes" : "All saved"}
              </Button>
            </div>
          </form>
        </div>

        <aside className="grid gap-4">
          <a href="#billing" className="u-surface u-row-hover block p-5">
            <p className="label text-slate">Active plan</p>
            <div className="mt-2 flex flex-wrap items-center gap-2.5">
              <p className="font-heading text-[26px] font-bold capitalize tracking-tight">
                {rest.plan}
              </p>
              <Badge tone="lime">{rest.messageCredits} credits</Badge>
            </div>
            <p className="mt-2 text-[13.5px] leading-[20px] text-slate">
              Manage monthly or yearly Paystack billing, trial status, and extra branches.
            </p>
          </a>
          <Link href="/onboarding" className="u-surface u-row-hover flex items-center gap-3 p-5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Guided setup</p>
              <p className="text-[14px] text-slate">
                {prog.completed
                  ? "Reopen the step-by-step setup wizard anytime."
                  : `${prog.done} of ${prog.total} steps done — continue setup.`}
              </p>
            </div>
            <IconChevronRight size={18} className="text-slate" />
          </Link>
          <Link
            href="/dashboard/branches"
            className="u-surface u-row-hover flex items-center gap-3 p-5"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Branches</p>
              <p className="text-[14px] text-slate">Add a location or edit an address.</p>
            </div>
            <IconChevronRight size={18} className="text-slate" />
          </Link>
          <Link
            href="/dashboard/staff"
            className="u-surface u-row-hover flex items-center gap-3 p-5"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Staff</p>
              <p className="text-[14px] text-slate">Invite your team and set their roles.</p>
            </div>
            <IconChevronRight size={18} className="text-slate" />
          </Link>
        </aside>
      </div>
    </>
  );
}
