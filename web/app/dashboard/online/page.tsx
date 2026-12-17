"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import { BranchDeliverySheet } from "@/components/online/BranchDeliverySheet";
import type { OnlineBranch, OnlineSettings, OnlineSettingsView } from "@/components/online/types";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  SkeletonRows,
  Switch,
  Textarea,
  useToast,
} from "@/components/ui";
import { IconBag, IconChevronRight, IconExternal, IconPin } from "@/components/ui/icons";
import { money, when } from "@/lib/format";
import { fromMinor, toMinor } from "@/lib/money";
import { useAccess } from "@/lib/rbac";

type Draft = {
  enabled: boolean;
  pickup: boolean;
  delivery: boolean;
  prepMinutes: string;
  minOrder: string;
  maxActiveOrders: string;
  allowLater: boolean;
  instructions: string;
  roadFactor: string;
};

const toDraft = (s: OnlineSettings): Draft => ({
  enabled: s.enabled,
  pickup: s.pickup,
  delivery: s.delivery,
  prepMinutes: String(s.prepMinutes || 20),
  minOrder: fromMinor(s.minOrder),
  maxActiveOrders: s.maxActiveOrders ? String(s.maxActiveOrders) : "",
  allowLater: s.allowLater,
  instructions: s.instructions || "",
  roadFactor: String(s.roadFactor || 1.3),
});

const PAUSES = [
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 0, label: "Until I resume" },
];

export default function OnlineOrderingPage() {
  const toast = useToast();
  const { can } = useAccess();
  const canEdit = can("online.update");
  const [view, setView] = useState<OnlineSettingsView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<OnlineBranch | null>(null);

  function apply(v: OnlineSettingsView) {
    setView(v);
    setDraft(toDraft(v.settings));
  }

  useEffect(() => {
    staffApi<OnlineSettingsView>("/api/online")
      .then(apply)
      .catch((e) => setErr(errText(e)));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const minOrder = toMinor(draft.minOrder || "0");
    const prep = Number(draft.prepMinutes);
    const cap = draft.maxActiveOrders ? Number(draft.maxActiveOrders) : 0;
    const factor = Number(draft.roadFactor.replace(",", "."));
    if (minOrder === null) return setErr("Enter the minimum order as a number, like 50 or 50.00.");
    if (!Number.isInteger(prep)) return setErr("Prep time is whole minutes.");
    if (!Number.isFinite(factor)) return setErr("Road factor is a number like 1.3.");
    setErr("");
    setBusy("save");
    try {
      const out = await staffApi<OnlineSettingsView>("/api/online", {
        method: "PUT",
        body: JSON.stringify({
          enabled: draft.enabled,
          pickup: draft.pickup,
          delivery: draft.delivery,
          prepMinutes: prep,
          minOrder,
          maxActiveOrders: cap,
          allowLater: draft.allowLater,
          instructions: draft.instructions,
          roadFactor: factor,
        }),
      });
      apply(out);
      toast.success(draft.enabled ? "Online ordering saved." : "Online ordering is off.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function pause(paused: boolean, minutes = 0) {
    setBusy(paused ? `pause-${minutes}` : "resume");
    try {
      const out = await staffApi<OnlineSettingsView>("/api/online/pause", {
        method: "PUT",
        body: JSON.stringify({ paused, minutes }),
      });
      if (out?.settings) apply(out);
      toast.success(paused ? "New online orders are paused." : "Online orders are back on.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function copyLink() {
    if (!view) return;
    try {
      await navigator.clipboard.writeText(view.link);
      toast.success("Link copied. Share it on WhatsApp, Instagram or your website.");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it.");
    }
  }

  if (!view || !draft) {
    return (
      <>
        <PageHeader title="Online ordering" />
        {err ? <Alert tone="error">{err}</Alert> : <SkeletonRows rows={4} height={96} />}
      </>
    );
  }

  const s = view.settings;
  const pausedNow = s.paused && (!s.pausedUntil || new Date(s.pausedUntil) > new Date());
  return (
    <>
      <PageHeader
        title="Online ordering"
        description="Your own ordering page for pickup and delivery. Customers pay up front; orders reach the kitchen once paid."
        actions={
          s.enabled ? (
            <div className="flex gap-2">
              <Button variant="white" onClick={copyLink}>
                Copy link
              </Button>
              <a className="u-btn u-btn-primary" href={view.link} target="_blank" rel="noreferrer">
                <IconExternal size={18} />
                <span>Open page</span>
              </a>
            </div>
          ) : undefined
        }
      />

      {s.enabled ? (
        <section className="u-surface u-surface-pad mb-6" aria-label="Taking orders">
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone={pausedNow ? "amber" : "green"} dot live={!pausedNow}>
              {pausedNow ? "Paused" : "Taking orders"}
            </Badge>
            <span className="text-[14px] text-slate">
              {pausedNow
                ? s.pausedUntil
                  ? `New orders resume ${when(s.pausedUntil)}.`
                  : "New orders are paused until someone resumes them."
                : "Pause when the kitchen is swamped. Orders already paid are not affected."}
            </span>
          </div>
          {can("online.pause") ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {pausedNow ? (
                <Button loading={busy === "resume"} onClick={() => pause(false)}>
                  Resume online orders
                </Button>
              ) : (
                PAUSES.map((p) => (
                  <Button
                    key={p.minutes}
                    variant="soft"
                    size="sm"
                    loading={busy === `pause-${p.minutes}`}
                    onClick={() => pause(true, p.minutes)}
                  >
                    Pause {p.label}
                  </Button>
                ))
              )}
            </div>
          ) : null}
          <p className="mt-4 break-all font-mono text-[13px] text-slate">{view.link}</p>
        </section>
      ) : null}

      {!view.hasPayouts ? (
        <Alert tone="warning" className="mb-4">
          Payouts aren&apos;t set up, so online payments won&apos;t settle to your account
          automatically. Add your bank or mobile money account in Settings.
        </Alert>
      ) : null}
      {!view.hasHours ? (
        <Alert tone="info" className="mb-4">
          No opening hours are set, so the page takes orders at any time. Add hours in Settings.
        </Alert>
      ) : null}

      <form onSubmit={save} className="u-surface u-surface-pad grid gap-5" noValidate>
        <fieldset className="grid gap-3" disabled={!canEdit}>
          <legend className="dash-section-title mb-2">How it works</legend>
          <Switch
            card
            label="Online ordering page"
            description="Turn your public ordering page on or off."
            checked={draft.enabled}
            onChange={(enabled) => setDraft({ ...draft, enabled })}
          />
          <Switch
            card
            label="Pickup"
            description="Customers order ahead and collect from a branch."
            checked={draft.pickup}
            onChange={(pickup) => setDraft({ ...draft, pickup })}
          />
          <Switch
            card
            label="Delivery"
            description={
              view.deliveryAllowed
                ? "Your riders deliver to customers within each branch's range."
                : "Included on Growth and Pro. Upgrade in Settings → Billing."
            }
            checked={draft.delivery}
            disabled={!view.deliveryAllowed}
            onChange={(delivery) => setDraft({ ...draft, delivery })}
          />
          <Switch
            card
            label="Let customers choose a later time today"
            description="Otherwise every order is as soon as possible."
            checked={draft.allowLater}
            onChange={(allowLater) => setDraft({ ...draft, allowLater })}
          />
        </fieldset>

        <fieldset className="grid gap-5 sm:grid-cols-2" disabled={!canEdit}>
          <legend className="dash-section-title mb-2 sm:col-span-2">Timing and limits</legend>
          <Field label="Usual prep time" hint="From payment to ready, in minutes.">
            <Input
              inputMode="numeric"
              value={draft.prepMinutes}
              onChange={(e) =>
                setDraft({ ...draft, prepMinutes: e.target.value.replace(/\D/g, "") })
              }
              maxLength={3}
            />
          </Field>
          <Field
            label="Minimum order"
            optional
            hint="For pickup and delivery. Fee steps can set higher ones."
          >
            <Input
              prefix={view.currency}
              inputMode="decimal"
              value={draft.minOrder}
              onChange={(e) =>
                setDraft({ ...draft, minOrder: e.target.value.replace(/[^\d.,]/g, "") })
              }
              maxLength={9}
            />
          </Field>
          <Field
            label="Kitchen limit"
            optional
            hint="Stop new online orders while this many are waiting or cooking. Empty means no limit."
          >
            <Input
              inputMode="numeric"
              value={draft.maxActiveOrders}
              onChange={(e) =>
                setDraft({ ...draft, maxActiveOrders: e.target.value.replace(/\D/g, "") })
              }
              maxLength={3}
            />
          </Field>
          <Field
            label="Road factor"
            hint="Straight-line distance × this ≈ road distance. 1.3 suits most towns; raise it if roads wind a lot."
          >
            <Input
              inputMode="decimal"
              value={draft.roadFactor}
              onChange={(e) =>
                setDraft({ ...draft, roadFactor: e.target.value.replace(/[^\d.,]/g, "") })
              }
              maxLength={4}
            />
          </Field>
          <Field
            label="Pickup note"
            optional
            className="sm:col-span-2"
            hint="Shown to pickup customers at checkout, e.g. where to collect."
          >
            <Textarea
              rows={2}
              maxLength={300}
              value={draft.instructions}
              onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
            />
          </Field>
        </fieldset>

        {err ? <Alert tone="error">{err}</Alert> : null}
        {canEdit ? (
          <Button
            type="submit"
            size="lg"
            loading={busy === "save"}
            className="sm:justify-self-start"
          >
            Save settings
          </Button>
        ) : null}
      </form>

      <h2 className="dash-section-title mb-3 mt-10">Branches</h2>
      <p className="-mt-1 mb-3 text-[14px] text-slate">
        Pin each branch on the map and set how far it delivers. Each delivery goes to the nearest
        branch that can take it.
      </p>
      <ul className="u-surface dash-list overflow-hidden">
        {view.branches.map((b) => {
          const bands = b.delivery.bands;
          return (
            <li key={b.id}>
              <button
                type="button"
                className="dash-row w-full text-left"
                onClick={() => setEditing(b)}
              >
                <span className="dash-avatar dash-avatar-sm" aria-hidden="true">
                  {b.location ? <IconPin size={16} /> : <IconBag size={16} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <span className="truncate">{b.name}</span>
                    {b.status.accepting ? (
                      <Badge tone="green">Open</Badge>
                    ) : (
                      <Badge tone="amber">
                        {b.status.reason?.split(".")[0] || "Not taking orders"}
                      </Badge>
                    )}
                  </p>
                  <p className="truncate text-[13px] text-slate">
                    {!b.location
                      ? "No location yet: set it to deliver"
                      : b.delivery.enabled && bands.length
                        ? `Delivers up to ${bands[bands.length - 1].upToKm} km · from ${money(bands[0].fee, view.currency)}`
                        : "Location set · not delivering"}
                  </p>
                </div>
                <IconChevronRight size={18} />
              </button>
            </li>
          );
        })}
      </ul>

      <BranchDeliverySheet
        branch={editing}
        currency={view.currency}
        deliveryAllowed={view.deliveryAllowed}
        canEdit={canEdit}
        onClose={() => setEditing(null)}
        onSaved={(v) => {
          apply(v);
          setEditing(null);
        }}
      />
    </>
  );
}
