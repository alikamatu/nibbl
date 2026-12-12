"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import { Badge, Button, Field, Input, Switch, TimePicker, useToast } from "@/components/ui";
import { IconClock } from "@/components/ui/icons";
import {
  WEEKDAYS,
  hhmmToMinutes,
  minutesToHHMM,
  type AutoRewards,
  type QuietWindow,
} from "./types";

type Props = {
  autoRewards: AutoRewards;
  quietHours: QuietWindow[];
  quietPhrase: string;
  proAllowed: boolean;
  currency: string;
  canUpdate: boolean;
  onChanged: () => Promise<void>;
};

export function AutoRewardsPanel({
  autoRewards,
  quietHours,
  quietPhrase,
  proAllowed,
  currency,
  canUpdate,
  onChanged,
}: Props) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(!autoRewards.welcomeDisabled);
  const [percent, setPercent] = useState(String(autoRewards.welcomePercent || 10));
  const [minSpend, setMinSpend] = useState(
    autoRewards.welcomeMinSpend ? (autoRewards.welcomeMinSpend / 100).toFixed(2) : ""
  );
  const [maxDiscount, setMaxDiscount] = useState(
    autoRewards.welcomeMaxDiscount ? (autoRewards.welcomeMaxDiscount / 100).toFixed(2) : ""
  );
  const [days, setDays] = useState(String(autoRewards.welcomeDays || 30));
  const [welcomeQuiet, setWelcomeQuiet] = useState(autoRewards.welcomeQuiet);
  const [streakVisits, setStreakVisits] = useState(
    autoRewards.streakVisits ? String(autoRewards.streakVisits) : ""
  );
  const [streakPercent, setStreakPercent] = useState(
    autoRewards.streakPercent ? String(autoRewards.streakPercent) : ""
  );
  const [busy, setBusy] = useState("");

  // Manual quiet hours editor state
  const [editingQuiet, setEditingQuiet] = useState(false);
  const [qDays, setQDays] = useState<number[]>(() =>
    quietHours.length ? Array.from(new Set(quietHours.map((w) => w.weekday))) : [2, 3, 4]
  );
  const [qStart, setQStart] = useState(() =>
    quietHours.length ? minutesToHHMM(quietHours[0].startMin) : "14:00"
  );
  const [qEnd, setQEnd] = useState(() =>
    quietHours.length ? minutesToHHMM(quietHours[0].endMin) : "17:00"
  );

  useEffect(() => {
    setEnabled(!autoRewards.welcomeDisabled);
    setPercent(String(autoRewards.welcomePercent || 10));
    setMinSpend(autoRewards.welcomeMinSpend ? (autoRewards.welcomeMinSpend / 100).toFixed(2) : "");
    setMaxDiscount(
      autoRewards.welcomeMaxDiscount ? (autoRewards.welcomeMaxDiscount / 100).toFixed(2) : ""
    );
    setDays(String(autoRewards.welcomeDays || 30));
    setWelcomeQuiet(autoRewards.welcomeQuiet);
    setStreakVisits(autoRewards.streakVisits ? String(autoRewards.streakVisits) : "");
    setStreakPercent(autoRewards.streakPercent ? String(autoRewards.streakPercent) : "");
  }, [autoRewards]);

  useEffect(() => {
    if (quietHours.length) {
      setQDays(Array.from(new Set(quietHours.map((w) => w.weekday))));
      setQStart(minutesToHHMM(quietHours[0].startMin));
      setQEnd(minutesToHHMM(quietHours[0].endMin));
    }
  }, [quietHours]);

  async function saveRewards(e: React.FormEvent) {
    e.preventDefault();
    const pct = Math.round(Number(percent || "10"));
    const expDays = Math.round(Number(days || "30"));
    const minVal = minSpend ? Math.round(Number(minSpend.replace(",", ".")) * 100) : 0;
    const capVal = maxDiscount ? Math.round(Number(maxDiscount.replace(",", ".")) * 100) : 0;
    const sVisits = streakVisits ? Math.round(Number(streakVisits)) : 0;
    const sPct = streakPercent ? Math.round(Number(streakPercent)) : 0;
    if (!Number.isFinite(pct) || pct < 1 || pct > 100) {
      toast.error("Welcome discount must be between 1% and 100%.");
      return;
    }
    if (!Number.isFinite(expDays) || expDays < 1 || expDays > 365) {
      toast.error("Expiry days must be between 1 and 365.");
      return;
    }
    setBusy("save");
    try {
      await staffApi("/api/coupons/auto-rewards", {
        method: "PUT",
        body: JSON.stringify({
          welcomeDisabled: !enabled,
          welcomePercent: pct,
          welcomeMinSpend: Math.max(0, minVal),
          welcomeMaxDiscount: Math.max(0, capVal),
          welcomeDays: expDays,
          welcomeQuiet: proAllowed ? welcomeQuiet : false,
          streakVisits: proAllowed ? Math.max(0, sVisits) : autoRewards.streakVisits,
          streakPercent: proAllowed ? Math.max(0, sPct) : autoRewards.streakPercent,
        }),
      });
      await onChanged();
      toast.success("Automatic rewards updated.");
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy("");
    }
  }

  async function detectQuiet() {
    setBusy("detect");
    try {
      const win = await staffApi<QuietWindow>("/api/quiet-hours/detect", {
        method: "POST",
        body: "{}",
      });
      await onChanged();
      toast.success(
        `Detected quiet stretch: ${win.label || `${minutesToHHMM(win.startMin)}–${minutesToHHMM(win.endMin)}`}.`
      );
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy("");
    }
  }

  async function saveQuietHours() {
    const startMin = hhmmToMinutes(qStart);
    const endMin = hhmmToMinutes(qEnd);
    if (qDays.length === 0) {
      toast.error("Select at least one day for quiet hours.");
      return;
    }
    if (endMin <= startMin) {
      toast.error("End time must be after start time.");
      return;
    }
    setBusy("quiet");
    try {
      const windows: QuietWindow[] = qDays.map((weekday) => ({
        weekday,
        startMin,
        endMin,
      }));
      await staffApi("/api/quiet-hours", {
        method: "PUT",
        body: JSON.stringify({ windows }),
      });
      await onChanged();
      setEditingQuiet(false);
      toast.success("Quiet hours saved.");
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy("");
    }
  }

  function toggleDay(day: number) {
    setQDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  }

  return (
    <section className="grid gap-5 lg:grid-cols-5">
      <form
        onSubmit={saveRewards}
        className="u-surface grid gap-5 rounded-[24px] p-5 sm:p-6 lg:col-span-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="label text-scan">Automatic rewards</p>
            <h2 className="mt-1 font-heading text-[20px] font-bold">Next-visit receipt coupon</h2>
            <p className="mt-0.5 text-[14px] text-slate">
              Issued automatically on every paid receipt to bring guests back.
            </p>
          </div>
          <Badge tone={enabled ? "green" : "neutral"}>{enabled ? "Active" : "Paused"}</Badge>
        </div>

        <Switch
          card
          label="Issue automatic coupon on every paid receipt"
          description="Guests see their personal single-use code on the digital receipt and receipt email."
          checked={enabled}
          disabled={!canUpdate}
          onChange={setEnabled}
        />

        {enabled ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Discount">
                <Input
                  inputMode="numeric"
                  prefix="%"
                  value={percent}
                  disabled={!canUpdate}
                  onChange={(e) => setPercent(e.target.value.replace(/[^\d]/g, ""))}
                  maxLength={3}
                />
              </Field>
              <Field label="Minimum spend" optional>
                <Input
                  inputMode="decimal"
                  prefix={currency}
                  value={minSpend}
                  disabled={!canUpdate}
                  placeholder="0.00"
                  onChange={(e) => setMinSpend(e.target.value.replace(/[^\d.,]/g, ""))}
                  maxLength={9}
                />
              </Field>
              <Field label="Max discount cap" optional hint="Protects large bills">
                <Input
                  inputMode="decimal"
                  prefix={currency}
                  value={maxDiscount}
                  disabled={!canUpdate}
                  placeholder="No cap"
                  onChange={(e) => setMaxDiscount(e.target.value.replace(/[^\d.,]/g, ""))}
                  maxLength={9}
                />
              </Field>
              <Field label="Valid for (days)">
                <Input
                  inputMode="numeric"
                  value={days}
                  disabled={!canUpdate}
                  onChange={(e) => setDays(e.target.value.replace(/[^\d]/g, ""))}
                  maxLength={3}
                />
              </Field>
            </div>

            <div className="rounded-2xl border border-[rgba(11,31,51,0.08)] bg-[rgba(11,31,51,0.02)] p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">Pro loyalty & quiet rules</span>
                <Badge tone={proAllowed ? "lime" : "neutral"}>
                  {proAllowed ? "Pro enabled" : "Pro plan"}
                </Badge>
              </div>
              <div className="grid gap-4">
                <Switch
                  label="Limit welcome coupons to quiet hours"
                  description={
                    proAllowed
                      ? "Only valid during your quiet windows to fill slower shifts."
                      : "Upgrade to Pro to steer return visits into quiet hours."
                  }
                  checked={welcomeQuiet}
                  disabled={!canUpdate || !proAllowed}
                  onChange={setWelcomeQuiet}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Loyalty streak trigger (visits / month)"
                    optional
                    hint="e.g. 3 visits in one month"
                  >
                    <Input
                      inputMode="numeric"
                      value={streakVisits}
                      disabled={!canUpdate || !proAllowed}
                      placeholder="Off"
                      onChange={(e) => setStreakVisits(e.target.value.replace(/[^\d]/g, ""))}
                      maxLength={2}
                    />
                  </Field>
                  <Field label="Streak reward %" optional hint="Replaces welcome % when reached">
                    <Input
                      inputMode="numeric"
                      prefix="%"
                      value={streakPercent}
                      disabled={!canUpdate || !proAllowed}
                      placeholder="20"
                      onChange={(e) => setStreakPercent(e.target.value.replace(/[^\d]/g, ""))}
                      maxLength={3}
                    />
                  </Field>
                </div>
              </div>
            </div>
          </>
        ) : null}

        {canUpdate ? (
          <div className="flex justify-end">
            <Button type="submit" loading={busy === "save"}>
              Save automatic rewards
            </Button>
          </div>
        ) : null}
      </form>

      <div className="u-surface flex flex-col justify-between gap-5 rounded-[24px] p-5 sm:p-6 lg:col-span-2">
        <div className="grid gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="label text-scan">Quiet hours</p>
              <h2 className="mt-1 font-heading text-[20px] font-bold">Slow-shift windows</h2>
            </div>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[rgba(11,31,51,0.06)] text-midnight">
              <IconClock size={18} />
            </span>
          </div>

          <div className="rounded-2xl bg-lime/60 px-4 py-3.5 text-midnight">
            <p className="text-[12px] font-semibold uppercase tracking-wider opacity-75">
              Current quiet window
            </p>
            <p className="mt-1 font-heading text-[16px] font-bold">
              {quietPhrase || "Not set yet"}
            </p>
          </div>

          <p className="text-[14px] text-slate">
            Quiet-hour coupons can only be redeemed during these times, helping fill empty tables
            without discounting peak dinner service.
          </p>

          {editingQuiet ? (
            <div className="grid gap-4 rounded-2xl border border-[rgba(11,31,51,0.1)] p-4">
              <div>
                <p className="u-label mb-2">Days of the week</p>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((d) => {
                    const active = qDays.includes(d.value);
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => toggleDay(d.value)}
                        className={`rounded-full px-3 py-1.5 text-[13px] font-semibold transition ${
                          active
                            ? "bg-midnight text-white"
                            : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
                        }`}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Starts">
                  <TimePicker value={qStart} onChange={setQStart} />
                </Field>
                <Field label="Ends">
                  <TimePicker value={qEnd} onChange={setQEnd} />
                </Field>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setEditingQuiet(false)}>
                  Cancel
                </Button>
                <Button size="sm" loading={busy === "quiet"} onClick={saveQuietHours}>
                  Save windows
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {canUpdate ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="white"
              size="sm"
              loading={busy === "detect"}
              disabled={!proAllowed}
              onClick={detectQuiet}
            >
              Auto-detect from sales
            </Button>
            <Button
              variant="soft"
              size="sm"
              disabled={!proAllowed}
              onClick={() => setEditingQuiet((v) => !v)}
            >
              {editingQuiet ? "Close editor" : "Set manually"}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
