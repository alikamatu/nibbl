"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Button,
  DatePicker,
  Field,
  Input,
  Segmented,
  Sheet,
  Switch,
  useToast,
} from "@/components/ui";
import { expiryPresets, isZeroIsoDate, type CouponOffer } from "./types";

type Props = {
  open: boolean;
  editing: CouponOffer | null;
  currency: string;
  proAllowed: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
};

const blank = {
  name: "",
  mode: "promo" as "promo" | "single",
  publicCode: "",
  maxUses: "",
  perGuestLimit: "1",
  kind: "percent" as "percent" | "fixed",
  value: "15",
  minSpend: "",
  maxDiscount: "",
  quietOnly: false,
  active: true,
  expiresDate: null as Date | null,
  expiresTime: "23:59",
};

export function OfferSheet({ open, editing, currency, proAllowed, onClose, onSaved }: Props) {
  const toast = useToast();
  const [form, setForm] = useState(blank);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrs({});
    if (editing) {
      let expDate: Date | null = null;
      let expTime = "23:59";
      if (!isZeroIsoDate(editing.expiresAt) && editing.expiresAt) {
        const d = new Date(editing.expiresAt);
        if (!Number.isNaN(d.getTime())) {
          expDate = d;
          expTime = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        }
      }
      setForm({
        name: editing.name,
        mode: editing.publicCode ? "promo" : "single",
        publicCode: editing.publicCode || "",
        maxUses: editing.maxUses ? String(editing.maxUses) : "",
        perGuestLimit: editing.perGuestLimit ? String(editing.perGuestLimit) : "",
        kind: editing.kind === "fixed" ? "fixed" : "percent",
        value:
          editing.kind === "percent" ? String(editing.value) : (editing.value / 100).toFixed(2),
        minSpend: editing.minSpend ? (editing.minSpend / 100).toFixed(2) : "",
        maxDiscount: editing.maxDiscount ? (editing.maxDiscount / 100).toFixed(2) : "",
        quietOnly: editing.quietOnly,
        active: editing.active,
        expiresDate: expDate,
        expiresTime: expTime,
      });
    } else {
      setForm(blank);
    }
  }, [open, editing]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(form.value.replace(",", "."));
    const min = form.minSpend ? Number(form.minSpend.replace(",", ".")) : 0;
    const cap = form.maxDiscount ? Number(form.maxDiscount.replace(",", ".")) : 0;
    const maxUses = form.maxUses ? Math.round(Number(form.maxUses)) : 0;
    const perGuest = form.perGuestLimit ? Math.round(Number(form.perGuestLimit)) : 0;

    const next: Record<string, string> = {};
    if (!form.name.trim()) next.name = "Give this offer a clear name.";
    if (form.mode === "promo") {
      const cleaned = form.publicCode.trim().toUpperCase();
      if (!cleaned) next.publicCode = "Enter a shareable code, like FRIDAY15.";
      else if (cleaned.length < 3 || cleaned.length > 24)
        next.publicCode = "Use 3 to 24 letters or numbers.";
    }
    if (!Number.isFinite(value) || value <= 0) next.value = "Enter an amount above zero.";
    else if (form.kind === "percent" && value > 100) next.value = "Percentage can't exceed 100%.";
    if (!Number.isFinite(min) || min < 0) next.minSpend = "Enter 0 or leave blank.";
    if (!Number.isFinite(cap) || cap < 0) next.maxDiscount = "Enter 0 or leave blank.";

    setErrs(next);
    if (Object.keys(next).length > 0) return;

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

    const payload = {
      name: form.name.trim(),
      kind: form.kind,
      value: form.kind === "percent" ? Math.round(value) : Math.round(value * 100),
      minSpend: Math.round(min * 100),
      maxDiscount: form.kind === "percent" ? Math.round(cap * 100) : 0,
      publicCode: form.mode === "promo" ? form.publicCode.trim().toUpperCase() : "",
      maxUses: form.mode === "promo" ? Math.max(0, maxUses) : 0,
      perGuestLimit: form.mode === "promo" ? Math.max(0, perGuest) : 0,
      expiresAt,
      oneTime: form.mode === "single",
      quietOnly: form.quietOnly,
      active: editing ? form.active : true,
    };

    setBusy(true);
    try {
      if (editing) {
        await staffApi(`/api/coupons/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        toast.success(`${payload.name} updated.`);
      } else {
        await staffApi("/api/coupons", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast.success(
          payload.publicCode
            ? `Promo code ${payload.publicCode} is live.`
            : `${payload.name} is ready to issue.`
        );
      }
      await onSaved();
      onClose();
    } catch (err) {
      setErrs({ name: errText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={editing ? "Edit offer" : "New offer"}>
      <form onSubmit={submit} className="grid gap-5" noValidate>
        <div className="grid gap-2">
          <p className="u-label">Offer type</p>
          <Segmented
            label="Offer type"
            value={form.mode}
            onChange={(mode) => setForm({ ...form, mode })}
            options={[
              { value: "promo", label: "Public promo code" },
              { value: "single", label: "Single-use personal codes" },
            ]}
          />
          <p className="text-[12.5px] text-slate">
            {form.mode === "promo"
              ? "One memorable code (like FRIDAY15) you can post on Instagram, WhatsApp, or table cards."
              : "Generate unique one-time codes (like AMA-7K4Q) for individual guests or VIPs."}
          </p>
        </div>

        <Field label="Offer name" error={errs.name} hint="Shown to your team in the dashboard.">
          <Input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder={form.mode === "promo" ? "Friday lunch promo" : "VIP thank-you"}
            maxLength={60}
            data-autofocus
          />
        </Field>

        {form.mode === "promo" ? (
          <div className="grid gap-4 rounded-2xl border border-[rgba(11,31,51,0.08)] bg-[rgba(11,31,51,0.02)] p-4">
            <Field
              label="Promo code"
              error={errs.publicCode}
              hint="Letters, numbers, or dashes. Guests type this at checkout."
            >
              <Input
                value={form.publicCode}
                onChange={(e) =>
                  setForm({
                    ...form,
                    publicCode: e.target.value.toUpperCase().replace(/[^A-Z0-9-_]/g, ""),
                  })
                }
                placeholder="FRIDAY15"
                maxLength={24}
                className="font-mono tracking-wider"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Max total uses" optional hint="Leave blank for unlimited">
                <Input
                  inputMode="numeric"
                  value={form.maxUses}
                  onChange={(e) =>
                    setForm({ ...form, maxUses: e.target.value.replace(/[^\d]/g, "") })
                  }
                  placeholder="Unlimited"
                  maxLength={6}
                />
              </Field>
              <Field label="Uses per guest" optional hint="Default 1 per signed-in guest">
                <Input
                  inputMode="numeric"
                  value={form.perGuestLimit}
                  onChange={(e) =>
                    setForm({ ...form, perGuestLimit: e.target.value.replace(/[^\d]/g, "") })
                  }
                  placeholder="1"
                  maxLength={3}
                />
              </Field>
            </div>
          </div>
        ) : null}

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

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={form.kind === "percent" ? "Percent off" : "Amount off"} error={errs.value}>
            <Input
              inputMode="decimal"
              prefix={form.kind === "percent" ? "%" : currency}
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value.replace(/[^\d.,]/g, "") })}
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

        {form.kind === "percent" ? (
          <Field
            label="Maximum discount cap"
            optional
            error={errs.maxDiscount}
            hint="Optional cap on large group bills (e.g. 20% off up to GH₵ 50)."
          >
            <Input
              inputMode="decimal"
              prefix={currency}
              value={form.maxDiscount}
              onChange={(e) =>
                setForm({ ...form, maxDiscount: e.target.value.replace(/[^\d.,]/g, "") })
              }
              placeholder="No cap"
              maxLength={10}
            />
          </Field>
        ) : null}

        <Field
          label="Expiry date & time"
          optional
          hint="Leave empty if the offer stays active until paused."
        >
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
          description={
            proAllowed
              ? "Only redeemable during your configured quiet windows."
              : "Available on the Pro plan."
          }
          checked={form.quietOnly}
          disabled={!proAllowed}
          onChange={(quietOnly) => setForm({ ...form, quietOnly })}
        />

        {editing ? (
          <Switch
            card
            label="Offer active"
            description="Pause to stop new redemptions without deleting history."
            checked={form.active}
            onChange={(active) => setForm({ ...form, active })}
          />
        ) : null}

        <Button type="submit" size="lg" block loading={busy}>
          {editing ? "Save changes" : form.mode === "promo" ? "Publish promo code" : "Create offer"}
        </Button>
      </form>
    </Sheet>
  );
}
