"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import {
  Badge,
  Button,
  DatePicker,
  EmptyState,
  Field,
  Input,
  Segmented,
  Sheet,
  SkeletonRows,
  Switch,
  useToast,
  type DatePreset,
} from "@/components/ui";
import { IconPlus, IconTicket } from "@/components/ui/icons";
import { money } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type Coupon = {
  id: string;
  name: string;
  kind: string;
  value: number;
  minSpend: number;
  quietOnly: boolean;
  active: boolean;
};
type Code = {
  id: string;
  code: string;
  offer: string;
  status: string;
  terms: string;
  guestProfileId?: string;
};

const expiryPresets: DatePreset[] = [
  {
    label: "In 7 days",
    date: () => new Date(Date.now() + 7 * 86400000),
  },
  {
    label: "In 30 days",
    date: () => new Date(Date.now() + 30 * 86400000),
  },
  {
    label: "In 90 days",
    date: () => new Date(Date.now() + 90 * 86400000),
  },
];

const blank = {
  name: "",
  kind: "percent" as "percent" | "fixed",
  value: "15",
  minSpend: "",
  quietOnly: true,
  expiresDate: null as Date | null,
  expiresTime: "23:59",
};

export default function CouponsPage() {
  const toast = useToast();
  const { can } = useAccess();
  const currency = useCurrency();
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [codes, setCodes] = useState<Code[]>([]);
  const [quiet, setQuiet] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [errs, setErrs] = useState<{ name?: string; value?: string; minSpend?: string }>({});
  const [busy, setBusy] = useState("");

  async function load() {
    const [c, k] = await Promise.all([
      staffApi<Coupon[]>("/api/coupons"),
      staffApi<Code[]>("/api/coupon-codes"),
    ]);
    setCoupons(c);
    setCodes(k);
  }
  useEffect(() => {
    load().catch((e) => {
      setCoupons([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(form.value.replace(",", "."));
    const min = form.minSpend ? Number(form.minSpend.replace(",", ".")) : 0;
    const next: typeof errs = {};
    if (!form.name.trim()) next.name = "Name the offer, like Quiet afternoon.";
    if (!Number.isFinite(value) || value <= 0) next.value = "Enter an amount above zero.";
    else if (form.kind === "percent" && value > 100) next.value = "A percentage can't be over 100.";
    if (!Number.isFinite(min) || min < 0) next.minSpend = "Enter a minimum, or leave it empty.";
    setErrs(next);
    if (Object.keys(next).length) return;
    setBusy("create");
    try {
      let expiresAt: string | undefined;
      if (form.expiresDate) {
        const [hh, mm] = (form.expiresTime || "23:59").split(":").map(Number);
        const dt = new Date(
          form.expiresDate.getFullYear(),
          form.expiresDate.getMonth(),
          form.expiresDate.getDate(),
          Number.isFinite(hh) ? hh : 23,
          Number.isFinite(mm) ? mm : 59,
          0
        );
        expiresAt = dt.toISOString();
      }
      await staffApi("/api/coupons", {
        method: "POST",
        body: JSON.stringify({
          name: form.name.trim(),
          kind: form.kind,
          // Percentages are whole numbers; fixed amounts and minimums are in minor units.
          value: form.kind === "percent" ? Math.round(value) : Math.round(value * 100),
          minSpend: Math.round(min * 100),
          expiresAt,
          quietOnly: form.quietOnly,
          oneTime: true,
          active: true,
        }),
      });
      await load();
      setOpen(false);
      toast.success(`${form.name.trim()} is ready to issue.`);
    } catch (e) {
      setErrs({ name: errText(e) });
    } finally {
      setBusy("");
    }
  }

  async function detect() {
    setBusy("detect");
    try {
      const win = await staffApi<{
        label?: string;
        weekday: number;
        startMin: number;
        endMin: number;
      }>("/api/quiet-hours/detect", { method: "POST", body: "{}" });
      const label = win.label || `Weekday ${win.weekday}, ${win.startMin}–${win.endMin}`;
      setQuiet(label);
      toast.info(`Your quietest stretch: ${label}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader
        title="Coupons"
        description="A percentage or a fixed amount, with a minimum spend and one use per guest."
        actions={
          <>
            {can("coupons.update") ? (
              <Button variant="white" loading={busy === "detect"} onClick={detect}>
                Quiet hours
              </Button>
            ) : null}
            {can("coupons.create") ? (
              <Button
                leading={<IconPlus size={18} />}
                onClick={() => {
                  setForm(blank);
                  setErrs({});
                  setOpen(true);
                }}
              >
                New offer
              </Button>
            ) : null}
          </>
        }
      />
      {quiet ? (
        <div className="u-enter mb-6 flex flex-wrap items-center gap-3 rounded-[24px] bg-lime px-5 py-4 text-midnight">
          <span className="label">Quiet hours</span>
          <span className="font-semibold">{quiet}</span>
        </div>
      ) : null}

      <h2 className="dash-section-title mb-3">Offers</h2>
      {coupons === null ? (
        <SkeletonRows rows={2} />
      ) : coupons.length === 0 ? (
        <EmptyState icon={<IconTicket size={26} />} title="No offers yet">
          Create one, then it&apos;s issued to guests when they come back.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {coupons.map((c) => (
            <li key={c.id} className="dash-row">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-scan font-heading text-[15px] font-bold text-white">
                {c.kind === "percent" ? `${c.value}%` : <IconTicket size={20} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{c.name}</p>
                <p className="text-[13px] text-slate">
                  {c.kind === "percent" ? `${c.value}% off` : `${money(c.value, currency)} off`}
                  {c.minSpend ? ` · min ${money(c.minSpend, currency)}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                {c.quietOnly ? <Badge tone="lime">Quiet hours</Badge> : null}
                {c.active ? null : <Badge>Paused</Badge>}
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2 className="dash-section-title mb-3 mt-10">Issued codes</h2>
      {codes.length === 0 ? (
        <p className="text-[15px] text-slate">Codes appear here once guests claim an offer.</p>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {codes.map((c) => (
            <li key={c.id} className="dash-row">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{c.offer}</p>
                <p className="truncate text-[13px] text-slate">{c.terms}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                <span className="rounded-lg bg-[rgba(11,31,51,0.05)] px-2.5 py-1 font-mono text-[13px] tracking-wider">
                  {c.code}
                </span>
                <Badge
                  tone={
                    c.status === "redeemed" ? "green" : c.status === "reserved" ? "amber" : "blue"
                  }
                >
                  <span className="capitalize">{c.status}</span>
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Sheet open={open} onClose={() => setOpen(false)} title="New offer">
        <form onSubmit={create} className="grid gap-5" noValidate>
          <Field label="Name" error={errs.name} hint="Only staff see this.">
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Quiet afternoon"
              maxLength={60}
              data-autofocus
            />
          </Field>
          <div className="grid gap-2">
            <p className="u-label">Discount</p>
            <Segmented
              label="Discount type"
              value={form.kind}
              onChange={(kind) => setForm({ ...form, kind })}
              options={[
                { value: "percent", label: "Percentage" },
                { value: "fixed", label: "Fixed amount" },
              ]}
            />
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label={form.kind === "percent" ? "Percent off" : "Amount off"}
              error={errs.value}
            >
              <Input
                inputMode="decimal"
                prefix={form.kind === "percent" ? "%" : currency}
                value={form.value}
                onChange={(e) =>
                  setForm({ ...form, value: e.target.value.replace(/[^\d.,]/g, "") })
                }
                maxLength={8}
              />
            </Field>
            <Field label="Minimum spend" optional error={errs.minSpend}>
              <Input
                inputMode="decimal"
                prefix={currency}
                value={form.minSpend}
                onChange={(e) =>
                  setForm({ ...form, minSpend: e.target.value.replace(/[^\d.,]/g, "") })
                }
                placeholder="0.00"
                maxLength={10}
              />
            </Field>
          </div>
          <Field label="Expiry date & time" optional hint="Leave empty if the offer stays open.">
            <DatePicker
              value={form.expiresDate}
              onChange={(expiresDate) => setForm({ ...form, expiresDate })}
              minDate={new Date()}
              presets={expiryPresets}
              showTime
              timeValue={form.expiresTime}
              onTimeChange={(expiresTime) => setForm({ ...form, expiresTime })}
              placeholder="No expiry"
              sheetTitle="Offer expiry"
            />
          </Field>
          <Switch
            card
            label="Quiet hours only"
            description="Only works in your slowest hours, to fill empty tables."
            checked={form.quietOnly}
            onChange={(quietOnly) => setForm({ ...form, quietOnly })}
          />
          <Button type="submit" size="lg" block loading={busy === "create"}>
            Create offer
          </Button>
        </form>
      </Sheet>
    </>
  );
}
