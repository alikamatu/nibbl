"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Button,
  Field,
  FilePick,
  Input,
  Select,
  Sheet,
  Switch,
  useToast,
} from "@/components/ui";
import { IconCheck, IconImage, IconPlus, IconX } from "@/components/ui/icons";
import { ACCEPTED_IMAGE_ATTR, optimizeImageFile } from "@/lib/image";
import { useAccess } from "@/lib/rbac";
import { formatMin12h, type MenuSchedule } from "@/components/menu/MenuControlPanel";

export type ItemPhoto = { id: string; url: string };

export type ModOption = {
  id: string;
  name: string;
  price: number;
  photoUrl?: string;
  soldOut?: boolean;
};

export type ModGroup = {
  id: string;
  name: string;
  required: boolean;
  max: number;
  options: ModOption[];
};

export type MenuItem = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  photoUrl: string;
  photos?: ItemPhoto[];
  soldOut: boolean;
  modifiers: ModGroup[];
  sort?: number;
  active: boolean;
  trackStock?: boolean;
  dailyStock?: number;
  stockRemaining?: number;
  lowStockAt?: number;
  scheduleIds?: string[];
};

export type MenuCat = { id: string; name: string; sort: number; scheduleIds?: string[] };

const MAX_PHOTOS = 6;
const uid = () => `tmp_${Math.random().toString(36).slice(2, 10)}`;
const fmtPrice = (minor: number) => (minor ? (minor / 100).toFixed(2) : "0");
const parsePrice = (raw: string) =>
  Math.max(0, Math.round(Number((raw || "0").replace(",", ".")) * 100));

export function ItemEditorSheet({
  item,
  cats,
  schedules = [],
  currency,
  onClose,
  onSaved,
}: {
  item: MenuItem | null;
  cats: MenuCat[];
  schedules?: MenuSchedule[];
  currency: string;
  onClose: () => void;
  onSaved: (updated: MenuItem) => void;
}) {
  const toast = useToast();
  const canDelete = useAccess().can("menu.delete");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [soldOut, setSoldOut] = useState(false);
  const [trackStock, setTrackStock] = useState(false);
  const [dailyStock, setDailyStock] = useState("20");
  const [stockRemaining, setStockRemaining] = useState("20");
  const [lowStockAt, setLowStockAt] = useState("3");
  const [scheduleIds, setScheduleIds] = useState<string[]>([]);
  const [photos, setPhotos] = useState<ItemPhoto[]>([]);
  const [modifiers, setModifiers] = useState<ModGroup[]>([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!item) return;
    setName(item.name);
    setDescription(item.description || "");
    setPrice(fmtPrice(item.price));
    setCategoryId(item.categoryId);
    setSoldOut(item.soldOut);
    setTrackStock(Boolean(item.trackStock));
    setDailyStock(String(item.dailyStock ?? 20));
    setStockRemaining(String(item.stockRemaining ?? item.dailyStock ?? 20));
    setLowStockAt(String(item.lowStockAt ?? 3));
    setScheduleIds(item.scheduleIds || []);
    setPhotos(
      item.photos?.length
        ? item.photos
        : item.photoUrl
          ? [{ id: "primary", url: item.photoUrl }]
          : []
    );
    setModifiers(item.modifiers || []);
    setErr("");
  }, [item]);

  if (!item) return null;

  function syncFromServer(updated: MenuItem) {
    setPhotos(
      updated.photos?.length
        ? updated.photos
        : updated.photoUrl
          ? [{ id: "primary", url: updated.photoUrl }]
          : []
    );
    setModifiers(updated.modifiers || []);
    onSaved(updated);
  }

  async function persistDetails(nextMods = modifiers): Promise<MenuItem> {
    if (!item) throw new Error("No item selected.");
    const parsedPrice = Number(price.replace(",", "."));
    if (!name.trim()) throw new Error("Name the dish.");
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0)
      throw new Error("Enter a valid price, like 45 or 45.50.");

    const cleanMods: ModGroup[] = nextMods
      .map((g) => ({
        id: g.id.startsWith("tmp_") ? "" : g.id,
        name: g.name.trim(),
        required: g.required,
        max: g.max > 0 ? g.max : 1,
        options: g.options
          .filter((o) => o.name.trim() !== "")
          .map((o) => ({
            id: o.id.startsWith("tmp_") ? "" : o.id,
            name: o.name.trim(),
            price: Math.max(0, o.price),
            photoUrl: o.photoUrl,
            soldOut: Boolean(o.soldOut),
          })),
      }))
      .filter((g) => g.name !== "" && g.options.length > 0);

    const parsedDaily = Math.max(0, Math.min(10000, parseInt(dailyStock || "0", 10) || 0));
    const parsedRem = Math.max(0, Math.min(10000, parseInt(stockRemaining || "0", 10) || 0));
    const parsedLow = Math.max(0, Math.min(1000, parseInt(lowStockAt || "3", 10) || 0));

    const updated = await staffApi<MenuItem>(`/api/items/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        categoryId,
        name: name.trim(),
        description: description.trim(),
        price: Math.round(parsedPrice * 100),
        soldOut: trackStock ? parsedRem <= 0 : soldOut,
        modifiers: cleanMods,
        sort: item.sort ?? 9,
        active: true,
        trackStock,
        dailyStock: parsedDaily,
        stockRemaining: parsedRem,
        lowStockAt: parsedLow,
        scheduleIds,
      }),
    });
    syncFromServer(updated);
    return updated;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy("save");
    try {
      await persistDetails();
      toast.success("Dish updated.");
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function uploadItemPhotos(files: File[]) {
    if (!item || !files.length) return;
    const slots = MAX_PHOTOS - photos.length;
    if (slots <= 0) {
      toast.error(`You can add up to ${MAX_PHOTOS} photos per dish.`);
      return;
    }
    const batch = files.slice(0, slots);
    if (files.length > slots) {
      toast.info(
        `Uploading the first ${slots} ${slots === 1 ? "photo" : "photos"} (max ${MAX_PHOTOS}).`
      );
    }
    setErr("");
    setBusy("photos");
    let uploadedCount = 0;
    try {
      for (const file of batch) {
        const optimized = await optimizeImageFile(file, {
          minWidth: 64,
          minHeight: 64,
          maxWidth: 1000,
          maxHeight: 1000,
          quality: 0.82,
        });
        const body = new FormData();
        body.append("file", optimized.blob, optimized.filename);
        const updated = await staffApi<MenuItem>(`/api/items/${item.id}/photos`, {
          method: "POST",
          body,
        });
        syncFromServer(updated);
        uploadedCount++;
      }
      if (uploadedCount > 0) {
        toast.success(
          `Added ${uploadedCount} ${uploadedCount === 1 ? "photo" : "photos"} (WebP optimized).`
        );
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function setPrimary(photoId: string) {
    if (!item) return;
    setBusy(`primary-${photoId}`);
    try {
      const updated = await staffApi<MenuItem>(`/api/items/${item.id}/photos/${photoId}/primary`, {
        method: "POST",
        body: "{}",
      });
      syncFromServer(updated);
      toast.success("Cover photo updated.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function removePhoto(photoId: string) {
    if (!item) return;
    setBusy(`del-${photoId}`);
    try {
      const updated = await staffApi<MenuItem>(`/api/items/${item.id}/photos/${photoId}`, {
        method: "DELETE",
      });
      syncFromServer(updated);
      toast.info("Photo removed.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  function addGroup() {
    setModifiers((prev) => [
      ...prev,
      {
        id: uid(),
        name: prev.length === 0 ? "Flavor" : "Options",
        required: prev.length === 0,
        max: 1,
        options: [{ id: uid(), name: "", price: 0, soldOut: false }],
      },
    ]);
  }

  function updateGroup(gIdx: number, patch: Partial<ModGroup>) {
    setModifiers((prev) => prev.map((g, i) => (i === gIdx ? { ...g, ...patch } : g)));
  }

  function removeGroup(gIdx: number) {
    setModifiers((prev) => prev.filter((_, i) => i !== gIdx));
  }

  function addOption(gIdx: number) {
    setModifiers((prev) =>
      prev.map((g, i) =>
        i === gIdx
          ? { ...g, options: [...g.options, { id: uid(), name: "", price: 0, soldOut: false }] }
          : g
      )
    );
  }

  function updateOption(gIdx: number, oIdx: number, patch: Partial<ModOption>) {
    setModifiers((prev) =>
      prev.map((g, i) =>
        i === gIdx
          ? { ...g, options: g.options.map((o, j) => (j === oIdx ? { ...o, ...patch } : o)) }
          : g
      )
    );
  }

  function removeOption(gIdx: number, oIdx: number) {
    setModifiers((prev) =>
      prev.map((g, i) =>
        i === gIdx ? { ...g, options: g.options.filter((_, j) => j !== oIdx) } : g
      )
    );
  }

  async function uploadOptionPhoto(gIdx: number, oIdx: number, file: File) {
    if (!item) return;
    const grp = modifiers[gIdx];
    const opt = grp?.options[oIdx];
    if (!grp || !opt || !grp.name.trim() || !opt.name.trim()) {
      toast.error("Name the flavor group and option first, then add its photo.");
      return;
    }
    setBusy(`opt-${opt.id}`);
    setErr("");
    try {
      // Auto-persist unsaved groups/options first so the option has a real server ID.
      let gid = grp.id;
      let oid = opt.id;
      if (gid.startsWith("tmp_") || oid.startsWith("tmp_")) {
        const saved = await persistDetails(modifiers);
        const matchedGroup = saved.modifiers.find(
          (g) => g.name.toLowerCase() === grp.name.trim().toLowerCase()
        );
        const matchedOpt = matchedGroup?.options.find(
          (o) => o.name.toLowerCase() === opt.name.trim().toLowerCase()
        );
        if (!matchedGroup || !matchedOpt) {
          throw new Error("Could not find that option after saving. Please try again.");
        }
        gid = matchedGroup.id;
        oid = matchedOpt.id;
      }

      const optimized = await optimizeImageFile(file, {
        minWidth: 64,
        minHeight: 64,
        maxWidth: 1000,
        maxHeight: 1000,
        quality: 0.82,
      });
      const body = new FormData();
      body.append("file", optimized.blob, optimized.filename);
      const updated = await staffApi<MenuItem>(
        `/api/items/${item.id}/modifiers/${encodeURIComponent(gid)}/options/${encodeURIComponent(oid)}/photo`,
        { method: "POST", body }
      );
      syncFromServer(updated);
      toast.success(`Photo added for ${opt.name}.`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function removeOptionPhoto(gIdx: number, oIdx: number) {
    if (!item) return;
    const grp = modifiers[gIdx];
    const opt = grp?.options[oIdx];
    if (!grp || !opt) return;
    setBusy(`opt-del-${opt.id}`);
    try {
      const updated = await staffApi<MenuItem>(
        `/api/items/${item.id}/modifiers/${encodeURIComponent(grp.id)}/options/${encodeURIComponent(opt.id)}/photo`,
        { method: "DELETE" }
      );
      syncFromServer(updated);
      toast.info(`Photo removed for ${opt.name}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <Sheet
      open={Boolean(item)}
      onClose={onClose}
      title={item.name}
      description="Photos, flavors, options, and availability."
    >
      <form onSubmit={handleSave} className="grid gap-6 pb-2" noValidate>
        {err ? <Alert tone="error">{err}</Alert> : null}

        {/* Dish gallery (1–6 photos) */}
        <section className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="u-label">
                Dish photos ({photos.length}/{MAX_PHOTOS})
              </p>
              <p className="u-hint">Upload multiple angles. First photo is the menu thumbnail.</p>
            </div>
            {photos.length < MAX_PHOTOS ? (
              <FilePick
                multiple
                accept={ACCEPTED_IMAGE_ATTR}
                variant="primary"
                size="sm"
                disabled={busy === "photos"}
                leading={
                  busy === "photos" ? (
                    <span className="u-spinner" aria-hidden="true" />
                  ) : (
                    <IconPlus size={16} />
                  )
                }
                onPickMany={uploadItemPhotos}
              >
                {busy === "photos" ? "Uploading…" : "Add photos"}
              </FilePick>
            ) : null}
          </div>

          {photos.length > 0 ? (
            <div className="grid grid-cols-3 gap-2.5">
              {photos.map((p, idx) => (
                <div
                  key={p.id}
                  className="group relative overflow-hidden rounded-[16px] bg-[#eef2f7] shadow-[var(--ui-shadow-1)]"
                >
                  <div className="aspect-square w-full overflow-hidden">
                    <img
                      src={p.url}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  {idx === 0 ? (
                    <span className="absolute left-1.5 top-1.5 rounded-full bg-midnight/85 px-2 py-0.5 text-[11px] font-semibold text-white">
                      Cover
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy === `primary-${p.id}`}
                      onClick={() => setPrimary(p.id)}
                      className="absolute left-1.5 top-1.5 rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-semibold text-midnight shadow-sm hover:bg-lime"
                    >
                      Set cover
                    </button>
                  )}
                  {canDelete ? (
                    <button
                      type="button"
                      aria-label="Remove photo"
                      disabled={busy === `del-${p.id}`}
                      onClick={() => removePhoto(p.id)}
                      className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-midnight/80 text-white hover:bg-alert"
                    >
                      <IconX size={13} />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[18px] border-2 border-dashed border-[rgba(11,31,51,0.1)] px-4 py-6 text-center text-sm text-slate">
              No photos yet. Add up to {MAX_PHOTOS} photos — auto-optimized to WebP.
            </div>
          )}
        </section>

        {/* Details */}
        <section className="grid gap-4 border-t border-[rgba(11,31,51,0.08)] pt-5">
          <Field label="Dish name">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Price">
              <Input
                prefix={currency}
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, ""))}
                maxLength={10}
              />
            </Field>
            <Field label="Category">
              <Select
                value={categoryId}
                onChange={setCategoryId}
                options={cats.map((c) => ({ value: c.id, label: c.name }))}
                sheetTitle="Category"
              />
            </Field>
          </div>
          <Field label="Description" optional>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ingredients, spice level, or portion size"
              maxLength={200}
            />
          </Field>
          <Switch
            card
            label="Available today"
            description="Turn off to mark the whole dish sold out."
            checked={!soldOut}
            onChange={(avail) => {
              setSoldOut(!avail);
              if (trackStock && !avail) setStockRemaining("0");
              if (trackStock && avail && (parseInt(stockRemaining || "0", 10) || 0) <= 0) {
                setStockRemaining(String(Math.max(1, parseInt(dailyStock || "1", 10) || 1)));
              }
            }}
          />
        </section>

        {/* Daily stock & meal schedule */}
        <section className="grid gap-4 border-t border-[rgba(11,31,51,0.08)] pt-5">
          <Switch
            card
            label="Track daily stock count"
            description="Automatically counts down as orders come in and marks sold out at 0."
            checked={trackStock}
            onChange={(next) => {
              setTrackStock(next);
              if (next && (!dailyStock || dailyStock === "0")) {
                setDailyStock("20");
                setStockRemaining("20");
              }
            }}
          />
          {trackStock ? (
            <div className="grid grid-cols-3 gap-3 rounded-[18px] bg-[rgba(11,31,51,0.035)] p-3.5">
              <Field label="Daily par" hint="Resets to this">
                <Input
                  inputMode="numeric"
                  value={dailyStock}
                  onChange={(e) => setDailyStock(e.target.value.replace(/\D/g, ""))}
                  maxLength={5}
                />
              </Field>
              <Field label="Left today" hint="0 = sold out">
                <Input
                  inputMode="numeric"
                  value={stockRemaining}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, "");
                    setStockRemaining(v);
                    setSoldOut((parseInt(v || "0", 10) || 0) <= 0);
                  }}
                  maxLength={5}
                />
              </Field>
              <Field label="Low badge" hint="“Only X left”">
                <Input
                  inputMode="numeric"
                  value={lowStockAt}
                  onChange={(e) => setLowStockAt(e.target.value.replace(/\D/g, ""))}
                  maxLength={3}
                />
              </Field>
            </div>
          ) : null}

          {schedules.length > 0 ? (
            <div>
              <p className="u-label">Serving schedule override</p>
              <p className="u-hint mb-2">
                Leave empty to inherit the category&apos;s schedule. Pick schedules below to serve
                this dish only at specific meal times.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setScheduleIds([])}
                  className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    scheduleIds.length === 0
                      ? "bg-midnight text-white"
                      : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.1)]"
                  }`}
                >
                  Inherit category
                </button>
                {schedules.map((sc) => {
                  const picked = scheduleIds.includes(sc.id);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() =>
                        setScheduleIds((prev) =>
                          prev.includes(sc.id)
                            ? prev.filter((id) => id !== sc.id)
                            : [...prev, sc.id]
                        )
                      }
                      className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                        picked
                          ? "bg-blue text-white"
                          : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.1)]"
                      }`}
                    >
                      {sc.name} · {formatMin12h(sc.startMin)}–{formatMin12h(sc.endMin)}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>

        {/* Flavors & options */}
        <section className="grid gap-4 border-t border-[rgba(11,31,51,0.08)] pt-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="u-label">Flavors &amp; options</p>
              <p className="u-hint">
                Add a photo per flavor — it switches automatically when guests select it.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="soft"
              leading={<IconPlus size={15} />}
              onClick={addGroup}
            >
              Add group
            </Button>
          </div>

          {modifiers.map((g, gIdx) => (
            <div key={g.id} className="grid gap-3 rounded-[20px] bg-[rgba(11,31,51,0.035)] p-3.5">
              <div className="flex items-center gap-2">
                <Input
                  value={g.name}
                  onChange={(e) => updateGroup(gIdx, { name: e.target.value })}
                  placeholder="Group name (e.g. Flavor, Size)"
                  wrapClassName="flex-1"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  icon
                  aria-label="Remove group"
                  onClick={() => removeGroup(gIdx)}
                >
                  <IconX size={16} />
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-4 px-1">
                <Switch
                  label={<span className="text-[13px] font-medium">Required</span>}
                  checked={g.required}
                  onChange={(required) => updateGroup(gIdx, { required })}
                />
                <Switch
                  label={<span className="text-[13px] font-medium">Allow multiple</span>}
                  checked={g.max > 1}
                  onChange={(multi) =>
                    updateGroup(gIdx, { max: multi ? Math.max(2, g.options.length) : 1 })
                  }
                />
              </div>

              <div className="grid gap-2.5">
                {g.options.map((o, oIdx) => (
                  <div
                    key={o.id}
                    className="grid gap-2.5 rounded-[16px] bg-white p-3 shadow-[var(--ui-shadow-1)]"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-[#eef2f7] text-slate">
                        {o.photoUrl ? (
                          <img
                            src={o.photoUrl}
                            alt=""
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <IconImage size={18} />
                        )}
                      </div>
                      <Input
                        value={o.name}
                        onChange={(e) => updateOption(gIdx, oIdx, { name: e.target.value })}
                        placeholder="Flavor or option name"
                        wrapClassName="flex-1"
                      />
                      <Input
                        prefix="+"
                        inputMode="decimal"
                        value={o.price ? String(o.price / 100) : ""}
                        onChange={(e) =>
                          updateOption(gIdx, oIdx, {
                            price: parsePrice(e.target.value.replace(/[^\d.,]/g, "")),
                          })
                        }
                        placeholder="0"
                        wrapClassName="w-[88px]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <FilePick
                          accept={ACCEPTED_IMAGE_ATTR}
                          size="sm"
                          variant="soft"
                          disabled={busy === `opt-${o.id}`}
                          leading={
                            busy === `opt-${o.id}` ? (
                              <span className="u-spinner" aria-hidden="true" />
                            ) : (
                              <IconImage size={14} />
                            )
                          }
                          onPick={(f) => uploadOptionPhoto(gIdx, oIdx, f)}
                        >
                          {o.photoUrl ? "Change photo" : "Flavor photo"}
                        </FilePick>
                        {o.photoUrl && canDelete ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            loading={busy === `opt-del-${o.id}`}
                            onClick={() => removeOptionPhoto(gIdx, oIdx)}
                          >
                            Remove
                          </Button>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateOption(gIdx, oIdx, { soldOut: !o.soldOut })}
                          className={`rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                            o.soldOut ? "bg-alert/10 text-alert" : "bg-[#148a4b]/10 text-[#148a4b]"
                          }`}
                        >
                          {o.soldOut ? "Sold out" : "In stock"}
                        </button>
                        {g.options.length > 1 ? (
                          <button
                            type="button"
                            aria-label="Remove option"
                            onClick={() => removeOption(gIdx, oIdx)}
                            className="grid h-7 w-7 place-items-center rounded-full text-slate hover:bg-alert/10 hover:text-alert"
                          >
                            <IconX size={14} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <Button
                type="button"
                size="sm"
                variant="white"
                leading={<IconPlus size={15} />}
                onClick={() => addOption(gIdx)}
              >
                Add flavor / option
              </Button>
            </div>
          ))}
        </section>

        <Button
          type="submit"
          size="lg"
          block
          loading={busy === "save"}
          leading={<IconCheck size={18} />}
        >
          Save dish
        </Button>
      </form>
    </Sheet>
  );
}
