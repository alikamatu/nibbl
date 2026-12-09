"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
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

type Rest = {
  name: string;
  address: string;
  phone: string;
  plan: string;
  currency: string;
  serviceChargeBps: number;
  taxBps: number;
  taxLabel: string;
  googleReviewUrl: string;
  receiptQr: boolean;
  welcomePercent: number;
  messageCredits: number;
  timezone: string;
};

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
const pct = (bps: number) => String(Math.round(bps) / 100);
const toBps = (s: string) => Math.round(Number(s.replace(",", ".")) * 100);

export default function SettingsPage() {
  const toast = useToast();
  const [rest, setRest] = useState<Rest | null>(null);
  const [saved, setSaved] = useState<Rest | null>(null);
  const [service, setService] = useState("");
  const [tax, setTax] = useState("");
  const [errs, setErrs] = useState<{ name?: string; service?: string; tax?: string; url?: string }>(
    {}
  );
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    staffApi<Rest>("/api/settings")
      .then((r) => {
        setRest(r);
        setSaved(r);
        setService(pct(r.serviceChargeBps));
        setTax(pct(r.taxBps));
      })
      .catch((e) => setLoadErr(errText(e)));
  }, []);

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
    JSON.stringify(saved) !== JSON.stringify(rest) ||
    service !== pct(saved?.serviceChargeBps || 0) ||
    tax !== pct(saved?.taxBps || 0);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!rest) return;
    const next: typeof errs = {};
    const s = toBps(service || "0");
    const t = toBps(tax || "0");
    if (!rest.name.trim()) next.name = "Your restaurant needs a name.";
    if (!Number.isFinite(s) || s < 0 || s > 5000) next.service = "Use a percent from 0 to 50.";
    if (!Number.isFinite(t) || t < 0 || t > 5000) next.tax = "Use a percent from 0 to 50.";
    if (rest.googleReviewUrl && !/^https:\/\//.test(rest.googleReviewUrl))
      next.url = "Paste the full link, starting with https://";
    setErrs(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const updated = await staffApi<Rest>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ ...rest, serviceChargeBps: s, taxBps: t }),
      });
      setRest(updated);
      setSaved(updated);
      setService(pct(updated.serviceChargeBps));
      setTax(pct(updated.taxBps));
      const raw = localStorage.getItem("nibbl.staff.profile");
      if (raw) {
        const profile = JSON.parse(raw);
        profile.restaurant = { ...profile.restaurant, ...updated };
        localStorage.setItem("nibbl.staff.profile", JSON.stringify(profile));
      }
      toast.success("Settings saved.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Settings"
        description="How your restaurant appears to guests, and what's added to every bill."
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <form onSubmit={save} className="grid gap-6" noValidate>
          <section className="u-surface u-surface-pad grid gap-5">
            <h2 className="dash-section-title">Restaurant</h2>
            <Field label="Name" error={errs.name}>
              <Input
                value={rest.name}
                onChange={(e) => setRest({ ...rest, name: e.target.value })}
                maxLength={80}
                autoComplete="organization"
              />
            </Field>
            <Field label="Address" optional>
              <Input
                value={rest.address}
                onChange={(e) => setRest({ ...rest, address: e.target.value })}
                maxLength={140}
                autoComplete="street-address"
              />
            </Field>
            <Field
              label="Google review link"
              optional
              error={errs.url}
              hint="Happy guests are offered this after they rate their visit."
            >
              <Input
                type="url"
                inputMode="url"
                value={rest.googleReviewUrl}
                onChange={(e) => setRest({ ...rest, googleReviewUrl: e.target.value.trim() })}
                placeholder="https://g.page/r/…"
                autoCapitalize="none"
              />
            </Field>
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
            <div className="grid grid-cols-2 gap-4">
              <Field label="Service charge" error={errs.service}>
                <Input
                  inputMode="decimal"
                  prefix="%"
                  value={service}
                  onChange={(e) => setService(e.target.value.replace(/[^\d.,]/g, ""))}
                  maxLength={5}
                />
              </Field>
              <Field label={rest.taxLabel || "Tax"} error={errs.tax}>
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

        <aside className="grid gap-4">
          <section className="u-surface u-surface-pad">
            <p className="label text-slate">Plan</p>
            <div className="mt-2 flex items-center gap-3">
              <p className="font-heading text-[28px] font-bold capitalize tracking-tight">
                {rest.plan}
              </p>
              <Badge tone="lime">{rest.messageCredits} message credits</Badge>
            </div>
            <p className="mt-3 text-[14px] leading-[21px] text-slate">
              Subscription billing isn&apos;t connected to a payment processor yet. The plan stored
              here is what the product enforces, and buying more message credits isn&apos;t
              connected either.
            </p>
          </section>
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
