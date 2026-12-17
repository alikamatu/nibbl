"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import { PlaceSearch, type Place } from "@/components/geo/PlaceSearch";
import { Alert, Button, Field, Input, Sheet, Skeleton, Switch, useToast } from "@/components/ui";
import { IconCrosshair, IconPlus, IconX } from "@/components/ui/icons";
import { currentLocation, type LatLng } from "@/lib/geo";
import { fromMinor, toMinor } from "@/lib/money";
import type { OnlineBranch, OnlineSettingsView } from "./types";

// Leaflet touches window, so the map loads in the browser only.
const LocationPicker = dynamic(() => import("@/components/geo/LocationPicker"), {
  ssr: false,
  loading: () => <Skeleton className="h-[280px] rounded-[20px] sm:h-[340px]" />,
});

type BandDraft = { upToKm: string; fee: string; minOrder: string; etaMinutes: string };

const toDraft = (b: OnlineBranch["delivery"]["bands"][number]): BandDraft => ({
  upToKm: String(b.upToKm),
  fee: fromMinor(b.fee),
  minOrder: b.minOrder ? fromMinor(b.minOrder) : "",
  etaMinutes: b.etaMinutes ? String(b.etaMinutes) : "",
});

/** Where a branch is, and how far and for how much it delivers. */
export function BranchDeliverySheet({
  branch,
  currency,
  deliveryAllowed,
  canEdit,
  onClose,
  onSaved,
}: {
  branch: OnlineBranch | null;
  currency: string;
  deliveryAllowed: boolean;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (v: OnlineSettingsView) => void;
}) {
  const toast = useToast();
  const [loc, setLoc] = useState<LatLng | null>(null);
  const [placeLabel, setPlaceLabel] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [bands, setBands] = useState<BandDraft[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "locate">("");

  useEffect(() => {
    if (!branch) return;
    setLoc(branch.location || null);
    setPlaceLabel("");
    setEnabled(branch.delivery.enabled);
    setBands(
      branch.delivery.bands.length
        ? branch.delivery.bands.map(toDraft)
        : [
            { upToKm: "3", fee: "", minOrder: "", etaMinutes: "" },
            { upToKm: "6", fee: "", minOrder: "", etaMinutes: "" },
          ]
    );
    setErr("");
  }, [branch]);

  const search = useCallback(
    async (q: string, signal: AbortSignal) => {
      const bias = loc ? `&lat=${loc.lat}&lng=${loc.lng}` : "";
      return staffApi<Place[]>(`/api/geo/search?q=${encodeURIComponent(q)}${bias}`, { signal });
    },
    [loc]
  );

  async function useHere() {
    setBusy("locate");
    setErr("");
    try {
      const p = await currentLocation();
      setLoc(p);
      setPlaceLabel("This device's location");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  function setBand(i: number, patch: Partial<BandDraft>) {
    setBands((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!branch) return;
    setErr("");
    const parsed = [];
    for (const [i, b] of bands.entries()) {
      const upToKm = Number(b.upToKm.replace(",", "."));
      const fee = toMinor(b.fee || "0");
      const minOrder = toMinor(b.minOrder || "0");
      const eta = b.etaMinutes ? Number(b.etaMinutes) : 0;
      if (!Number.isFinite(upToKm) || upToKm <= 0)
        return setErr(`Fee step ${i + 1}: enter a distance in km.`);
      if (fee === null) return setErr(`Fee step ${i + 1}: enter the fee, like 15 or 15.50.`);
      if (minOrder === null)
        return setErr(`Fee step ${i + 1}: the minimum order should be a number.`);
      if (!Number.isInteger(eta) || eta < 0)
        return setErr(`Fee step ${i + 1}: ride time is whole minutes.`);
      parsed.push({ upToKm, fee, minOrder, etaMinutes: eta });
    }
    if (enabled && !loc) return setErr("Set the branch location before turning on delivery.");
    setBusy("save");
    try {
      const out = await staffApi<OnlineSettingsView>(`/api/online/branches/${branch.id}`, {
        method: "PUT",
        body: JSON.stringify({ location: loc, delivery: { enabled, bands: parsed } }),
      });
      toast.success(`${branch.name} saved.`);
      onSaved(out);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <Sheet
      open={!!branch}
      onClose={onClose}
      variant="sheet"
      title={branch ? `${branch.name}: location & delivery` : ""}
      description="Deliveries go to the nearest branch that reaches the customer. Distance is estimated from this pin."
    >
      {branch ? (
        <form onSubmit={save} className="grid gap-5" noValidate>
          <fieldset className="grid gap-3" disabled={!canEdit}>
            <legend className="u-label mb-1">Where the branch is</legend>
            <PlaceSearch
              search={search}
              onPick={(p) => {
                setLoc({ lat: p.lat, lng: p.lng });
                setPlaceLabel(p.label);
              }}
              placeholder="Search for the branch address or a nearby place"
            />
            <Button
              type="button"
              variant="soft"
              leading={<IconCrosshair size={18} />}
              loading={busy === "locate"}
              onClick={useHere}
            >
              Use this device&apos;s location
            </Button>
            <LocationPicker
              value={loc}
              onChange={(p) => {
                setLoc(p);
                setPlaceLabel("Pin moved");
              }}
            />
            {loc ? (
              <p className="text-[13px] text-slate">
                {placeLabel ? `${placeLabel} · ` : ""}
                <span className="font-mono">
                  {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
                </span>
              </p>
            ) : (
              <p className="text-[13px] text-slate">
                No location yet. Search above, or use this device at the branch.
              </p>
            )}
          </fieldset>

          <fieldset className="grid gap-3" disabled={!canEdit}>
            <legend className="u-label mb-1">Delivery from this branch</legend>
            {!deliveryAllowed ? (
              <Alert tone="info">
                Delivery is included on Growth and Pro. Pickup works on every plan.
              </Alert>
            ) : null}
            <Switch
              card
              label="Deliver from this branch"
              description="Customers in range get this branch's prices and delivery time."
              checked={enabled}
              disabled={!deliveryAllowed || !canEdit}
              onChange={setEnabled}
            />
            <p className="text-[14px] text-slate">
              Fee steps by road distance. The last step is the furthest you deliver. Leave a fee
              empty for free delivery; leave ride time empty to estimate it from the distance.
            </p>
            <ol className="grid gap-3">
              {bands.map((b, i) => (
                <li key={i} className="u-surface grid gap-3 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[14px] font-semibold">
                      {i === 0 ? "From 0" : `From ${bands[i - 1].upToKm || "…"}`} to{" "}
                      {b.upToKm || "…"} km
                    </span>
                    {bands.length > 1 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        icon
                        aria-label={`Remove fee step ${i + 1}`}
                        onClick={() => setBands((bs) => bs.filter((_, j) => j !== i))}
                      >
                        <IconX size={16} />
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Field label="Up to (km)">
                      <Input
                        inputMode="decimal"
                        value={b.upToKm}
                        onChange={(e) =>
                          setBand(i, { upToKm: e.target.value.replace(/[^\d.,]/g, "") })
                        }
                        maxLength={5}
                      />
                    </Field>
                    <Field label="Fee">
                      <Input
                        prefix={currency}
                        inputMode="decimal"
                        placeholder="0.00"
                        value={b.fee}
                        onChange={(e) =>
                          setBand(i, { fee: e.target.value.replace(/[^\d.,]/g, "") })
                        }
                        maxLength={9}
                      />
                    </Field>
                    <Field label="Min. order" optional>
                      <Input
                        prefix={currency}
                        inputMode="decimal"
                        value={b.minOrder}
                        onChange={(e) =>
                          setBand(i, { minOrder: e.target.value.replace(/[^\d.,]/g, "") })
                        }
                        maxLength={9}
                      />
                    </Field>
                    <Field label="Ride (min)" optional>
                      <Input
                        inputMode="numeric"
                        value={b.etaMinutes}
                        onChange={(e) =>
                          setBand(i, { etaMinutes: e.target.value.replace(/\D/g, "") })
                        }
                        maxLength={3}
                      />
                    </Field>
                  </div>
                </li>
              ))}
            </ol>
            {bands.length < 8 ? (
              <Button
                type="button"
                variant="soft"
                leading={<IconPlus size={18} />}
                onClick={() =>
                  setBands((bs) => {
                    const last = Number(bs[bs.length - 1]?.upToKm || 0);
                    return [
                      ...bs,
                      { upToKm: String(last + 3), fee: "", minOrder: "", etaMinutes: "" },
                    ];
                  })
                }
              >
                Add a fee step
              </Button>
            ) : null}
          </fieldset>

          {err ? <Alert tone="error">{err}</Alert> : null}
          {canEdit ? (
            <Button type="submit" size="lg" block loading={busy === "save"}>
              Save branch
            </Button>
          ) : null}
        </form>
      ) : null}
    </Sheet>
  );
}
