"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { BrandColorPicker } from "@/components/brand/BrandColorPicker";
import { CoverUpload } from "@/components/brand/CoverUpload";
import { HoursEditor } from "@/components/brand/HoursEditor";
import { LogoCropper, type LogoCropperHandle } from "@/components/brand/LogoCropper";
import { errText, staffApi } from "@/components/dash/Shell";
import { Logo } from "@/components/Logo";
import { PlanStep } from "@/components/onboarding/PlanStep";
import {
  MenuStep,
  StaffStep,
  TablesStep,
  type CreatedCategory,
  type CreatedItem,
  type CreatedTable,
  type StaffMember,
} from "@/components/onboarding/StepsExtra";
import { Alert, Badge, Button, Field, Input, Select, Skeleton, useToast } from "@/components/ui";
import { IconArrowLeft, IconArrowRight, IconCheck, IconExternal } from "@/components/ui/icons";
import { staffToken } from "@/lib/api";
import { billingApi, type BillingInterval, type BillingOverview, type PlanId } from "@/lib/billing";
import {
  DEFAULT_BRAND_ACCENT,
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_BRAND_SURFACE,
  resolveBrandTheme,
  type BrandSurface,
} from "@/lib/brandTheme";
import { money } from "@/lib/format";
import {
  ONBOARDING_STEPS,
  detectBrowserTimezone,
  normalizeHours,
  onboardingProgress,
  syncCachedRestaurant,
  timezoneOptions,
  type DayHours,
  type OnboardingStepKey,
  type RestaurantProfile,
} from "@/lib/profile";
import "./onboarding.css";

const pctStr = (bps: number) => String(Math.round(bps || 0) / 100);
const toBps = (s: string) => Math.round(Number((s || "0").replace(",", ".")) * 100);

export function OnboardingFlow() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();

  const [rest, setRest] = useState<RestaurantProfile | null>(null);
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<PlanId>("starter");
  const [selectedInterval, setSelectedInterval] = useState<BillingInterval>("monthly");
  const [pricingIntentPlan, setPricingIntentPlan] = useState<PlanId | null>(null);
  const [subscribingNow, setSubscribingNow] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [stepIndex, setStepIndex] = useState(0);
  const [doneScreen, setDoneScreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const logoRef = useRef<LogoCropperHandle>(null);

  // Form states for steps 1-6
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [brandColor, setBrandColor] = useState(DEFAULT_BRAND_PRIMARY);
  const [brandAccent, setBrandAccent] = useState(DEFAULT_BRAND_ACCENT);
  const [brandSurface, setBrandSurface] = useState<BrandSurface>(DEFAULT_BRAND_SURFACE);
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [address, setAddress] = useState("");
  const [website, setWebsite] = useState("");
  const [instagram, setInstagram] = useState("");
  const [facebook, setFacebook] = useState("");
  const [tiktok, setTiktok] = useState("");
  const [xHandle, setXHandle] = useState("");
  const [mapsUrl, setMapsUrl] = useState("");
  const [googleReviewUrl, setGoogleReviewUrl] = useState("");
  const [hours, setHours] = useState<DayHours[]>(() => normalizeHours());
  const [timezone, setTimezone] = useState("UTC");
  const [detectedTz, setDetectedTz] = useState("UTC");
  const [servicePct, setServicePct] = useState("0");
  const [taxLabel, setTaxLabel] = useState("VAT");
  const [taxPct, setTaxPct] = useState("0");

  // Data for steps 7-9
  const [tables, setTables] = useState<CreatedTable[]>([]);
  const [categories, setCategories] = useState<CreatedCategory[]>([]);
  const [items, setItems] = useState<CreatedItem[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);

  const requestedStep = params.get("step") as OnboardingStepKey | null;

  useEffect(() => {
    if (!staffToken()) {
      router.replace("/login?next=/onboarding");
      return;
    }
    const browserTz = detectBrowserTimezone();
    setDetectedTz(browserTz);

    Promise.all([
      staffApi<{ restaurant: RestaurantProfile; role: string }>("/api/me"),
      billingApi.get().catch(() => null),
      staffApi<CreatedTable[]>("/api/tables").catch(() => []),
      staffApi<CreatedCategory[]>("/api/categories").catch(() => []),
      staffApi<CreatedItem[]>("/api/items").catch(() => []),
      staffApi<StaffMember[]>("/api/staff").catch(() => []),
    ])
      .then(([me, bill, t, c, i, st]) => {
        if (me.role !== "owner") {
          router.replace("/dashboard");
          return;
        }
        const r = me.restaurant;
        setRest(r);
        if (bill) setBilling(bill);
        syncCachedRestaurant(r);

        let intentPlan: PlanId | null = null;
        let intentInterval: BillingInterval | null = null;
        try {
          const raw = sessionStorage.getItem("nibbl.onboarding.planIntent");
          if (raw) {
            const parsed = JSON.parse(raw) as { plan?: string; interval?: string };
            if (parsed.plan === "starter" || parsed.plan === "growth" || parsed.plan === "pro") {
              intentPlan = parsed.plan;
            }
            if (parsed.interval === "yearly" || parsed.interval === "monthly") {
              intentInterval = parsed.interval;
            }
          }
        } catch {
          /* ignore */
        }
        if (intentPlan) setPricingIntentPlan(intentPlan);
        const currentPlan: PlanId = r.plan === "pro" || r.plan === "growth" ? r.plan : "starter";
        setSelectedPlan(intentPlan || currentPlan);
        setSelectedInterval(intentInterval || bill?.billingInterval || "monthly");
        setName(r.name || "");
        setDescription(r.description || "");
        const theme = resolveBrandTheme(r);
        setBrandColor(theme.primary);
        setBrandAccent(theme.accent);
        setBrandSurface(theme.surface);
        setPhone(r.phone || "");
        setWhatsapp(r.whatsapp || "");
        setContactEmail(r.contactEmail || "");
        setAddress(r.address || "");
        setWebsite(r.website || "");
        setInstagram(r.socials?.instagram || "");
        setFacebook(r.socials?.facebook || "");
        setTiktok(r.socials?.tiktok || "");
        setXHandle(r.socials?.x || "");
        setMapsUrl(r.mapsUrl || "");
        setGoogleReviewUrl(r.googleReviewUrl || "");
        setHours(normalizeHours(r.hours));
        setTimezone(!r.timezone || r.timezone === "UTC" ? browserTz : r.timezone);
        setServicePct(pctStr(r.serviceChargeBps));
        setTaxLabel(r.taxLabel && r.taxLabel !== "Tax" ? r.taxLabel : r.taxLabel || "VAT");
        setTaxPct(pctStr(r.taxBps));
        setTables(t);
        setCategories(c);
        setItems(i);
        setStaff(st);

        if (requestedStep) {
          const idx = ONBOARDING_STEPS.findIndex((s) => s.key === requestedStep);
          if (idx >= 0) setStepIndex(idx);
        } else {
          const prog = onboardingProgress(r.onboarding);
          const idx = ONBOARDING_STEPS.findIndex((s) => s.key === prog.next.key);
          if (idx >= 0) setStepIndex(idx);
        }
      })
      .catch((e) => setLoadErr(errText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const step = ONBOARDING_STEPS[stepIndex];
  const tzOpts = useMemo(() => timezoneOptions(timezone, detectedTz), [timezone, detectedTz]);

  function applyRestaurant(updated: RestaurantProfile) {
    setRest(updated);
    syncCachedRestaurant(updated);
  }

  async function markStep(key: OnboardingStepKey, state: "done" | "skipped") {
    const updated = await staffApi<RestaurantProfile>(`/api/onboarding/${key}`, {
      method: "PUT",
      body: JSON.stringify({ state }),
    });
    applyRestaurant(updated);
    return updated;
  }

  async function finishOnboarding() {
    const updated = await staffApi<RestaurantProfile>("/api/onboarding/finish", {
      method: "PUT",
      body: JSON.stringify({}),
    });
    applyRestaurant(updated);
    setDoneScreen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function advance(markAs: "done" | "skipped") {
    if (stepIndex < ONBOARDING_STEPS.length - 1) {
      await markStep(step.key, markAs);
      setStepIndex((i) => i + 1);
      setErr("");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      await markStep(step.key, markAs);
      await finishOnboarding();
    }
  }

  async function handleContinue() {
    if (!rest) return;
    setErr("");
    setBusy(true);
    try {
      switch (step.key) {
        case "plan": {
          const isTrialing = !billing || billing.billingStatus === "trialing";
          if (isTrialing) {
            const updatedBill = await billingApi.switchTrialPlan(selectedPlan, selectedInterval);
            setBilling(updatedBill);
            applyRestaurant({
              ...rest,
              plan: updatedBill.plan,
              messageCredits: updatedBill.usage.messageCredits,
            });
          }
          try {
            sessionStorage.removeItem("nibbl.onboarding.planIntent");
          } catch {
            /* ignore */
          }
          await advance("done");
          break;
        }
        case "brand": {
          if (!name.trim()) {
            setErr("Add your restaurant's name.");
            setBusy(false);
            return;
          }
          if (logoRef.current?.hasPending()) {
            await logoRef.current.savePending();
          }
          const updated = await staffApi<RestaurantProfile>("/api/profile", {
            method: "PATCH",
            body: JSON.stringify({
              name: name.trim(),
              description: description.trim(),
              brandColor,
              brandAccent,
              brandSurface,
            }),
          });
          applyRestaurant(updated);
          await advance("done");
          break;
        }
        case "cover": {
          await advance(rest.coverUrl ? "done" : "skipped");
          break;
        }
        case "contact": {
          const updated = await staffApi<RestaurantProfile>("/api/profile", {
            method: "PATCH",
            body: JSON.stringify({
              phone: phone.trim(),
              whatsapp: whatsapp.trim(),
              contactEmail: contactEmail.trim(),
              address: address.trim(),
            }),
          });
          applyRestaurant(updated);
          const filled = Boolean(
            phone.trim() || whatsapp.trim() || contactEmail.trim() || address.trim()
          );
          await advance(filled ? "done" : "skipped");
          break;
        }
        case "online": {
          const updated = await staffApi<RestaurantProfile>("/api/profile", {
            method: "PATCH",
            body: JSON.stringify({
              website: website.trim(),
              mapsUrl: mapsUrl.trim(),
              googleReviewUrl: googleReviewUrl.trim(),
              socials: {
                instagram: instagram.trim(),
                facebook: facebook.trim(),
                tiktok: tiktok.trim(),
                x: xHandle.trim(),
              },
            }),
          });
          applyRestaurant(updated);
          const filled = Boolean(
            website.trim() ||
            mapsUrl.trim() ||
            googleReviewUrl.trim() ||
            instagram.trim() ||
            facebook.trim() ||
            tiktok.trim() ||
            xHandle.trim()
          );
          await advance(filled ? "done" : "skipped");
          break;
        }
        case "hours": {
          const updated = await staffApi<RestaurantProfile>("/api/profile", {
            method: "PATCH",
            body: JSON.stringify({ hours, timezone }),
          });
          applyRestaurant(updated);
          await advance("done");
          break;
        }
        case "bills": {
          const s = toBps(servicePct);
          const t = toBps(taxPct);
          if (!Number.isFinite(s) || s < 0 || s > 5000) {
            setErr("Use a service charge between 0% and 50%.");
            setBusy(false);
            return;
          }
          if (!Number.isFinite(t) || t < 0 || t > 5000) {
            setErr("Use a tax rate between 0% and 50%.");
            setBusy(false);
            return;
          }
          const updated = await staffApi<RestaurantProfile>("/api/profile", {
            method: "PATCH",
            body: JSON.stringify({
              serviceChargeBps: s,
              taxBps: t,
              taxLabel: taxLabel.trim() || "Tax",
            }),
          });
          applyRestaurant(updated);
          await advance("done");
          break;
        }
        case "tables": {
          await advance(tables.length > 0 ? "done" : "skipped");
          break;
        }
        case "menu": {
          await advance(items.length > 0 ? "done" : "skipped");
          break;
        }
        case "staff": {
          const hasTeammates = staff.some((m) => m.role !== "owner");
          await advance(hasTeammates ? "done" : "skipped");
          break;
        }
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubscribeNow() {
    if (!rest) return;
    setErr("");
    setSubscribingNow(true);
    try {
      await markStep("plan", "done");
      try {
        sessionStorage.removeItem("nibbl.onboarding.planIntent");
        sessionStorage.setItem("nibbl.billing.returnTo", "/onboarding?step=brand");
      } catch {
        /* ignore */
      }
      const res = await billingApi.checkout({
        plan: selectedPlan,
        interval: selectedInterval,
        extraBranches: 0,
      });
      window.location.href = res.authorizationUrl;
    } catch (e) {
      setErr(errText(e));
      setSubscribingNow(false);
    }
  }

  async function handlePlanBumped(updated: BillingOverview) {
    setBilling(updated);
    setSelectedPlan(updated.plan);
    if (rest) {
      applyRestaurant({
        ...rest,
        plan: updated.plan,
        messageCredits: updated.usage.messageCredits,
      });
    }
  }

  async function handleSkip() {
    if (!step.skippable) return;
    setErr("");
    setBusy(true);
    try {
      await advance("skipped");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  if (loadErr) {
    return (
      <div className="onb">
        <div className="onb-col px-4 py-12">
          <Alert tone="error" title="Could not open setup">
            {loadErr}
          </Alert>
          <div className="mt-4">
            <Link href="/dashboard" className="u-btn u-btn-primary">
              Go to dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!rest) {
    return (
      <div className="onb">
        <div className="onb-col gap-4 px-4 py-12">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-12 w-3/4" />
          <Skeleton className="h-64 rounded-[24px]" />
        </div>
      </div>
    );
  }

  if (doneScreen) {
    const prog = onboardingProgress(rest.onboarding);
    const firstTable = tables[0];
    return (
      <div className="onb">
        <div className="onb-col px-4 py-10 sm:px-6">
          <Logo className="h-7 w-auto" />
          <div className="u-enter mt-8 grid gap-6">
            <div className="u-surface u-surface-pad grid justify-items-center gap-4 text-center">
              <span className="u-check-badge">
                <IconCheck size={30} strokeWidth={2.5} />
              </span>
              <div>
                <p className="label text-scan">Setup complete</p>
                <h1 className="onb-title mt-2">{rest.name} is ready.</h1>
                <p className="onb-lead mx-auto max-w-[38ch]">
                  You completed {prog.done} of {prog.total} setup steps. You can edit any detail
                  anytime in Settings.
                </p>
              </div>
              <div className="mt-2 grid w-full gap-2.5 sm:grid-cols-2">
                <Link href="/dashboard" className="u-btn u-btn-primary u-btn-lg u-btn-block">
                  <span>Open dashboard</span>
                  <IconArrowRight size={18} />
                </Link>
                {firstTable ? (
                  <a
                    href={`/t/${firstTable.token}`}
                    target="_blank"
                    rel="noreferrer"
                    className="u-btn u-btn-soft u-btn-lg u-btn-block"
                  >
                    <span>Preview guest menu</span>
                    <IconExternal size={18} />
                  </a>
                ) : (
                  <Link href="/dashboard/tables" className="u-btn u-btn-soft u-btn-lg u-btn-block">
                    <span>Add tables &amp; QR cards</span>
                  </Link>
                )}
              </div>
            </div>

            {/* Payouts setup nudge (#6) */}
            <div className="u-surface flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="min-w-0 flex-1">
                <p className="label text-scan">Next step · Live payments</p>
                <p className="mt-1 font-heading text-[18px] font-bold text-midnight">
                  Connect your bank or Mobile Money for payouts
                </p>
                <p className="mt-0.5 text-[14px] leading-5 text-slate">
                  Link a settlement account in Settings so Paystack Card and Mobile Money orders
                  land directly in your account.
                </p>
              </div>
              <Link href="/dashboard/settings#payouts" className="u-btn u-btn-dark u-btn-md">
                <span>Connect payouts</span>
                <IconArrowRight size={16} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const progressPct = Math.round(((stepIndex + 1) / ONBOARDING_STEPS.length) * 100);
  const sampleSubtotal = 10000;
  const sampleService = Math.round((sampleSubtotal * Math.max(0, toBps(servicePct) || 0)) / 10000);
  const sampleTax = Math.round((sampleSubtotal * Math.max(0, toBps(taxPct) || 0)) / 10000);
  const sampleTotal = sampleSubtotal + sampleService + sampleTax;
  const activeStaffCount = staff.filter((m) => m.active !== false).length;
  const recommendedPlan: PlanId =
    tables.length > 70 || activeStaffCount > 15
      ? "pro"
      : tables.length > 20 || activeStaffCount > 4
        ? "growth"
        : pricingIntentPlan || "growth";
  const recommendedLabel =
    tables.length > 20 || activeStaffCount > 4
      ? "Recommended for your size"
      : pricingIntentPlan
        ? "Selected from pricing"
        : "Most popular";
  const selectedPlanName =
    selectedPlan === "pro" ? "Pro" : selectedPlan === "growth" ? "Growth" : "Starter";

  return (
    <div className="onb">
      <div className="onb-col">
        <header className="onb-top">
          <div className="onb-top-row">
            {stepIndex > 0 ? (
              <button
                type="button"
                className="u-btn u-btn-soft u-btn-sm u-btn-icon"
                aria-label="Previous step"
                onClick={() => {
                  setStepIndex((i) => Math.max(0, i - 1));
                  setErr("");
                }}
              >
                <IconArrowLeft size={18} />
              </button>
            ) : (
              <Logo className="h-6 w-auto" />
            )}

            <span className="font-mono text-[12px] font-bold uppercase tracking-[0.12em] text-slate">
              Step {stepIndex + 1} of {ONBOARDING_STEPS.length}
            </span>

            <Link
              href="/dashboard"
              className="text-[14px] font-semibold text-slate transition hover:text-midnight"
            >
              Finish later
            </Link>
          </div>
          <div
            className="onb-track"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemax={100}
          >
            <div className="onb-bar" style={{ width: `${progressPct}%` }} />
          </div>
        </header>

        <main id="main" className="onb-main">
          <div key={step.key} className="u-enter grid gap-6">
            <header>
              <p className="label text-scan">{step.shortTitle}</p>
              <h1 className="onb-title mt-2">{step.title}</h1>
              <p className="onb-lead">{step.subtitle}</p>
            </header>

            {err ? <Alert tone="error">{err}</Alert> : null}

            {/* Step 1: Choose your plan */}
            {step.key === "plan" ? (
              <PlanStep
                billing={billing}
                selectedPlan={selectedPlan}
                interval={selectedInterval}
                recommendedPlan={recommendedPlan}
                recommendedLabel={recommendedLabel}
                onPlanChange={setSelectedPlan}
                onIntervalChange={setSelectedInterval}
              />
            ) : null}

            {/* Step 2: Brand + Short description (#1 & #4) */}
            {step.key === "brand" ? (
              <div className="grid gap-5">
                <section className="u-surface u-surface-pad grid gap-5">
                  <LogoCropper
                    ref={logoRef}
                    logoUrl={rest.logoUrl}
                    restaurantName={name || rest.name}
                    onChange={applyRestaurant}
                  />
                  <Field label="Restaurant name">
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={80}
                      placeholder="Olive & Oak"
                      autoComplete="organization"
                    />
                  </Field>
                  <Field
                    label="Short description"
                    optional
                    hint="One line guests see under your name, such as “Ghanaian grill · Osu”."
                  >
                    <Input
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      maxLength={140}
                      placeholder="Ghanaian grill · Osu"
                    />
                  </Field>
                </section>

                <section className="u-surface u-surface-pad">
                  <BrandColorPicker
                    value={{ brandColor, brandAccent, brandSurface }}
                    onChange={(next) => {
                      setBrandColor(next.brandColor);
                      setBrandAccent(next.brandAccent);
                      setBrandSurface(next.brandSurface);
                    }}
                    restaurantName={name || rest.name}
                    description={description}
                    logoUrl={rest.logoUrl}
                    coverUrl={rest.coverUrl}
                  />
                </section>
              </div>
            ) : null}

            {/* Step 2: Cover photo (#5) */}
            {step.key === "cover" ? (
              <CoverUpload
                coverUrl={rest.coverUrl}
                logoUrl={rest.logoUrl}
                restaurantName={name || rest.name}
                description={description || rest.description}
                onChange={applyRestaurant}
              />
            ) : null}

            {/* Step 3: Contact + WhatsApp for guests (#2 & #6) */}
            {step.key === "contact" ? (
              <section className="u-surface u-surface-pad grid gap-5">
                <Field label="Main phone number" optional hint="Printed on receipts and PDFs.">
                  <Input
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+233 24 000 0000"
                    autoComplete="tel"
                  />
                </Field>
                <Field
                  label="WhatsApp number for guests"
                  optional
                  hint="Separate from your main phone — linked in your guest menu footer."
                >
                  <Input
                    type="tel"
                    inputMode="tel"
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="+233 20 000 0000"
                  />
                </Field>
                <Field
                  label="Public contact email"
                  optional
                  hint="Shown on receipts and your guest menu footer."
                >
                  <Input
                    type="email"
                    inputMode="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="hello@restaurant.com"
                    autoCapitalize="none"
                  />
                </Field>
                <Field label="Street address" optional hint="Appears on receipts and your menu.">
                  <Input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="12 Oxford Street, Osu, Accra"
                    maxLength={200}
                    autoComplete="street-address"
                  />
                </Field>
              </section>
            ) : null}

            {/* Step 4: Online socials + Google review & Maps links (#3 & #7) */}
            {step.key === "online" ? (
              <div className="grid gap-5">
                <section className="u-surface u-surface-pad grid gap-4">
                  <div>
                    <h2 className="dash-section-title">Website &amp; social profiles</h2>
                    <p className="mt-1 text-[13px] text-slate">
                      Enter a @handle or full URL. Shown in your guest menu footer.
                    </p>
                  </div>
                  <Field label="Website" optional>
                    <Input
                      type="url"
                      inputMode="url"
                      value={website}
                      onChange={(e) => setWebsite(e.target.value)}
                      placeholder="oliveandoak.com"
                      autoCapitalize="none"
                    />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Instagram" optional>
                      <Input
                        value={instagram}
                        onChange={(e) => setInstagram(e.target.value)}
                        placeholder="@oliveandoak"
                        autoCapitalize="none"
                      />
                    </Field>
                    <Field label="Facebook" optional>
                      <Input
                        value={facebook}
                        onChange={(e) => setFacebook(e.target.value)}
                        placeholder="oliveandoak"
                        autoCapitalize="none"
                      />
                    </Field>
                    <Field label="TikTok" optional>
                      <Input
                        value={tiktok}
                        onChange={(e) => setTiktok(e.target.value)}
                        placeholder="@oliveandoak"
                        autoCapitalize="none"
                      />
                    </Field>
                    <Field label="X (Twitter)" optional>
                      <Input
                        value={xHandle}
                        onChange={(e) => setXHandle(e.target.value)}
                        placeholder="@oliveandoak"
                        autoCapitalize="none"
                      />
                    </Field>
                  </div>
                </section>

                <section className="u-surface u-surface-pad grid gap-4">
                  <div>
                    <h2 className="dash-section-title">Google Maps &amp; reviews</h2>
                    <p className="mt-1 text-[13px] text-slate">
                      Help guests find you and invite happy diners to leave a review.
                    </p>
                  </div>
                  <Field label="Google Maps link" optional>
                    <Input
                      type="url"
                      inputMode="url"
                      value={mapsUrl}
                      onChange={(e) => setMapsUrl(e.target.value)}
                      placeholder="https://maps.google.com/?q=…"
                      autoCapitalize="none"
                    />
                  </Field>
                  <Field
                    label="Google review link"
                    optional
                    hint="Offered automatically when a guest leaves a 4 or 5 star rating."
                  >
                    <Input
                      type="url"
                      inputMode="url"
                      value={googleReviewUrl}
                      onChange={(e) => setGoogleReviewUrl(e.target.value)}
                      placeholder="https://g.page/r/…"
                      autoCapitalize="none"
                    />
                  </Field>
                </section>
              </div>
            ) : null}

            {/* Step 5: Opening hours & Timezone (#8 & #9) */}
            {step.key === "hours" ? (
              <div className="grid gap-5">
                <section className="u-surface u-surface-pad grid gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="u-label">Timezone</p>
                    {timezone === detectedTz && detectedTz !== "UTC" ? (
                      <Badge tone="lime">Detected from your device</Badge>
                    ) : null}
                  </div>
                  <Select
                    value={timezone}
                    onChange={setTimezone}
                    options={tzOpts}
                    sheetTitle="Timezone"
                  />
                  <p className="u-hint">
                    Order timestamps, sales reports, and quiet hours rely on this timezone.
                  </p>
                </section>

                <HoursEditor value={hours} onChange={setHours} />
              </div>
            ) : null}

            {/* Step 6: Bill settings (#10) */}
            {step.key === "bills" ? (
              <div className="grid gap-5">
                <section className="u-surface u-surface-pad grid gap-5">
                  <Field
                    label="Service charge (%)"
                    hint="Set to 0 if you don't add a service charge."
                  >
                    <Input
                      inputMode="decimal"
                      prefix="%"
                      value={servicePct}
                      onChange={(e) => setServicePct(e.target.value.replace(/[^\d.,]/g, ""))}
                      maxLength={5}
                    />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Tax name" hint="Shown on bills, e.g. VAT or GST.">
                      <Input
                        value={taxLabel}
                        onChange={(e) => setTaxLabel(e.target.value)}
                        placeholder="VAT"
                        maxLength={20}
                      />
                    </Field>
                    <Field label="Tax rate (%)">
                      <Input
                        inputMode="decimal"
                        prefix="%"
                        value={taxPct}
                        onChange={(e) => setTaxPct(e.target.value.replace(/[^\d.,]/g, ""))}
                        maxLength={5}
                      />
                    </Field>
                  </div>
                </section>

                <section className="rounded-[22px] bg-white p-5 shadow-[var(--ui-shadow-1)]">
                  <p className="label text-slate">Example bill</p>
                  <div className="mt-3 grid gap-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="font-mono text-slate">Subtotal</span>
                      <span className="money">{money(sampleSubtotal, rest.currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-mono text-slate">
                        Service charge ({servicePct || "0"}%)
                      </span>
                      <span className="money">{money(sampleService, rest.currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-mono text-slate">
                        {taxLabel.trim() || "Tax"} ({taxPct || "0"}%)
                      </span>
                      <span className="money">{money(sampleTax, rest.currency)}</span>
                    </div>
                    <div className="mt-2 flex justify-between border-t border-mist pt-2 font-heading text-lg font-bold">
                      <span>Total</span>
                      <span className="money">{money(sampleTotal, rest.currency)}</span>
                    </div>
                  </div>
                </section>
              </div>
            ) : null}

            {/* Step 8: First tables (#11) */}
            {step.key === "tables" ? (
              <TablesStep
                tables={tables}
                plan={selectedPlan}
                canSwitchTrial={!billing || billing.billingStatus === "trialing"}
                onPlanBumped={handlePlanBumped}
                onCreated={setTables}
              />
            ) : null}

            {/* Step 9: First menu items (#12) */}
            {step.key === "menu" ? (
              <MenuStep
                currency={rest.currency || "GHS"}
                categories={categories}
                items={items}
                onUpdated={(c, i) => {
                  setCategories(c);
                  setItems(i);
                }}
              />
            ) : null}

            {/* Step 10: Invite staff (#13) */}
            {step.key === "staff" ? (
              <StaffStep
                staff={staff}
                plan={selectedPlan}
                canSwitchTrial={!billing || billing.billingStatus === "trialing"}
                onPlanBumped={handlePlanBumped}
                onAdded={setStaff}
              />
            ) : null}
          </div>
        </main>

        <footer className="onb-foot">
          <div className="grid gap-2">
            <Button
              type="button"
              variant="primary"
              size="lg"
              block
              loading={busy}
              disabled={subscribingNow}
              trailing={<IconArrowRight size={18} />}
              onClick={handleContinue}
            >
              {step.key === "plan"
                ? billing?.billingStatus === "active"
                  ? `Continue with ${billing.planName}`
                  : `Start 30-day free trial on ${selectedPlanName}`
                : stepIndex === ONBOARDING_STEPS.length - 1
                  ? "Finish setup"
                  : "Save & continue"}
            </Button>
            {step.key === "plan" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                block
                loading={subscribingNow}
                disabled={busy}
                onClick={handleSubscribeNow}
              >
                Or subscribe now with Paystack ({selectedInterval})
              </Button>
            ) : step.skippable ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                block
                disabled={busy}
                onClick={handleSkip}
              >
                {stepIndex === ONBOARDING_STEPS.length - 1 ? "Skip and finish" : "Skip for now"}
              </Button>
            ) : null}
          </div>
        </footer>
      </div>
    </div>
  );
}
