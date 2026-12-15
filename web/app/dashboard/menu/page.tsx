"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import { ItemEditorSheet, type MenuCat, type MenuItem } from "@/components/menu/ItemEditorSheet";
import {
  MenuControlPanel,
  formatMin12h,
  type MenuControlState,
} from "@/components/menu/MenuControlPanel";
import {
  Alert,
  Badge,
  Button,
  ChipGroup,
  EmptyState,
  Field,
  FilePick,
  Input,
  Select,
  Sheet,
  SkeletonRows,
  Switch,
  useToast,
} from "@/components/ui";
import {
  IconCheck,
  IconClock,
  IconEdit,
  IconImage,
  IconMenuBook,
  IconMinus,
  IconPlus,
} from "@/components/ui/icons";
import { money } from "@/lib/format";
import { useAccess } from "@/lib/rbac";
import { ACCEPTED_IMAGE_ATTR, optimizeImageFile } from "@/lib/image";

function matchesSchedules(ids: string[] | undefined, activeSet: Set<string>): boolean {
  if (!ids || ids.length === 0) return true; // All-day
  return ids.some((id) => activeSet.has(id));
}

export default function MenuManager() {
  const toast = useToast();
  const currency = useCurrency();
  const [cats, setCats] = useState<MenuCat[]>([]);
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [control, setControl] = useState<MenuControlState | null>(null);
  const [cat, setCat] = useState("");
  const [previewMode, setPreviewMode] = useState<string>("all");
  const [err, setErr] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [catSheet, setCatSheet] = useState<
    { mode: "create" } | { mode: "edit"; cat: MenuCat } | null
  >(null);
  const [catForm, setCatForm] = useState<{ name: string; scheduleIds: string[] }>({
    name: "",
    scheduleIds: [],
  });
  const [form, setForm] = useState({ name: "", price: "", categoryId: "" });
  const [formErr, setFormErr] = useState<{ name?: string; price?: string }>({});
  const [busy, setBusy] = useState("");
  const { can, canAny } = useAccess();
  const canAdd = can("menu.create");
  const canEdit = can("menu.update");
  const canSwitch = canAny("menu.availability", "menu.update");

  const load = useCallback(async () => {
    const [c, i, mc] = await Promise.all([
      staffApi<MenuCat[]>("/api/categories"),
      staffApi<MenuItem[]>("/api/items"),
      staffApi<MenuControlState>("/api/menu/control").catch(() => null),
    ]);
    setCats(c);
    setItems(i);
    if (mc) setControl(mc);
    setCat((cur) => (cur && c.some((x) => x.id === cur) ? cur : c[0]?.id || ""));
  }, []);

  useEffect(() => {
    load().catch((e) => {
      setErr(errText(e));
      setItems([]);
    });
  }, [load]);

  // Refresh live when stock changes from orders, KDS, or another staff device.
  useEffect(() => {
    const onLive = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === "menu.changed") {
        load().catch(() => {});
      }
    };
    window.addEventListener("nibbl:live", onLive);
    return () => window.removeEventListener("nibbl:live", onLive);
  }, [load]);

  const schedules = useMemo(() => control?.schedules || [], [control?.schedules]);
  const scheduleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const sc of schedules) map.set(sc.id, sc.name);
    return map;
  }, [schedules]);

  const catById = useMemo(() => {
    const map = new Map<string, MenuCat>();
    for (const c of cats) map.set(c.id, c);
    return map;
  }, [cats]);

  const previewActiveIds = useMemo(() => {
    if (previewMode === "all") return null;
    if (previewMode === "now") {
      return new Set((control?.eval?.active || []).map((s) => s.id));
    }
    return new Set([previewMode]);
  }, [previewMode, control?.eval?.active]);

  const visibleCats = useMemo(() => {
    if (!previewActiveIds) return cats;
    return cats.filter((c) => matchesSchedules(c.scheduleIds, previewActiveIds));
  }, [cats, previewActiveIds]);

  const activeCatId = useMemo(() => {
    if (visibleCats.some((c) => c.id === cat)) return cat;
    return visibleCats[0]?.id || "";
  }, [visibleCats, cat]);

  const activeCat = catById.get(activeCatId) || null;

  const shown = useMemo(() => {
    return (items || []).filter((it) => {
      if (activeCatId && it.categoryId !== activeCatId) return false;
      if (previewActiveIds) {
        const parentCat = catById.get(it.categoryId);
        const effectiveIds = it.scheduleIds?.length ? it.scheduleIds : parentCat?.scheduleIds;
        if (!matchesSchedules(effectiveIds, previewActiveIds)) return false;
        if (previewMode === "now" && !control?.showSoldOut) {
          if (it.soldOut || (it.trackStock && (it.stockRemaining ?? 0) <= 0)) return false;
        }
      }
      return true;
    });
  }, [items, activeCatId, previewActiveIds, catById, previewMode, control?.showSoldOut]);

  const trackedCount = useMemo(() => (items || []).filter((i) => i.trackStock).length, [items]);
  const lowStockCount = useMemo(
    () =>
      (items || []).filter(
        (i) =>
          i.trackStock &&
          (i.stockRemaining ?? 0) > 0 &&
          (i.stockRemaining ?? 0) <= (i.lowStockAt || 3)
      ).length,
    [items]
  );
  const soldOut = useMemo(() => (items || []).filter((i) => i.soldOut).length, [items]);

  async function toggle(item: MenuItem) {
    setBusy(item.id);
    try {
      await staffApi(`/api/items/${item.id}/availability`, {
        method: "PUT",
        body: JSON.stringify({ soldOut: !item.soldOut }),
      });
      await load();
      toast.success(
        item.soldOut ? `${item.name} is back on.` : `${item.name} is sold out for today.`
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function bumpStock(item: MenuItem, delta: number) {
    setBusy(`${item.id}:stock`);
    try {
      const updated = await staffApi<MenuItem>(`/api/items/${item.id}/stock`, {
        method: "PUT",
        body: JSON.stringify({ delta }),
      });
      setItems((prev) => (prev ? prev.map((x) => (x.id === updated.id ? updated : x)) : prev));
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  function openAdd() {
    setForm({ name: "", price: "", categoryId: activeCatId || cats[0]?.id || "" });
    setFormErr({});
    setAdding(true);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const price = Number(form.price.replace(",", "."));
    const errs: typeof formErr = {};
    if (!form.name.trim()) errs.name = "Name the dish.";
    if (!form.price || !Number.isFinite(price) || price < 0)
      errs.price = "Enter a price, like 45 or 45.50.";
    setFormErr(errs);
    if (errs.name || errs.price) return;
    setBusy("add");
    try {
      const created = await staffApi<MenuItem>("/api/items", {
        method: "POST",
        body: JSON.stringify({
          categoryId: form.categoryId,
          name: form.name.trim(),
          price: Math.round(price * 100),
          description: "",
          soldOut: false,
          modifiers: [],
          sort: 9,
          active: true,
        }),
      });
      await load();
      setCat(form.categoryId);
      setAdding(false);
      setEditing(created);
      toast.success(`${form.name.trim()} is on the menu. Add photos, stock, or flavors now.`);
    } catch (e) {
      setFormErr({ name: errText(e) });
    } finally {
      setBusy("");
    }
  }

  function openCreateCategory() {
    setCatForm({ name: "", scheduleIds: [] });
    setCatSheet({ mode: "create" });
  }

  function openEditCategory(c: MenuCat) {
    setCatForm({ name: c.name, scheduleIds: c.scheduleIds || [] });
    setCatSheet({ mode: "edit", cat: c });
  }

  async function saveCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!catSheet) return;
    if (!catForm.name.trim()) {
      toast.error("Give the category a name.");
      return;
    }
    setBusy("cat");
    try {
      const url =
        catSheet.mode === "edit" ? `/api/categories/${catSheet.cat.id}` : "/api/categories";
      const method = catSheet.mode === "edit" ? "PATCH" : "POST";
      const saved = await staffApi<MenuCat>(url, {
        method,
        body: JSON.stringify({
          name: catForm.name.trim(),
          sort: catSheet.mode === "edit" ? catSheet.cat.sort : cats.length + 1,
          active: true,
          scheduleIds: catForm.scheduleIds,
        }),
      });
      await load();
      setCat(saved.id);
      setCatSheet(null);
      toast.success(
        catSheet.mode === "edit"
          ? `Updated ${saved.name} schedule.`
          : `Added category ${saved.name}.`
      );
    } catch (ex) {
      toast.error(errText(ex));
    } finally {
      setBusy("");
    }
  }

  async function quickPhotos(item: MenuItem, files: File[]) {
    if (!files.length) return;
    setBusy(item.id + "photo");
    try {
      for (const file of files.slice(0, 6)) {
        const optimized = await optimizeImageFile(file, {
          minWidth: 64,
          minHeight: 64,
          maxWidth: 1000,
          maxHeight: 1000,
          quality: 0.82,
        });
        const body = new FormData();
        body.append("file", optimized.blob, optimized.filename);
        await staffApi(`/api/items/${item.id}/photos`, { method: "POST", body });
      }
      await load();
      toast.success(`Updated photos for ${item.name}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader
        title="Menu"
        description={
          soldOut
            ? `${soldOut} ${soldOut === 1 ? "item is" : "items are"} sold out for today.`
            : "Meal schedules, daily stock counts, photos, and flavors. Changes update guest tables instantly."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canAdd ? (
              <Button
                variant="white"
                size="sm"
                leading={<IconPlus size={16} />}
                onClick={openCreateCategory}
              >
                Add category
              </Button>
            ) : null}
            {canAdd ? (
              <Button leading={<IconPlus size={18} />} onClick={openAdd} disabled={!cats.length}>
                Add item
              </Button>
            ) : null}
          </div>
        }
      />

      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}

      <MenuControlPanel
        control={control}
        canEdit={canEdit}
        canResetStock={canSwitch}
        trackedCount={trackedCount}
        lowStockCount={lowStockCount}
        soldOutCount={soldOut}
        previewMode={previewMode}
        onPreviewChange={setPreviewMode}
        onUpdated={(next) => {
          setControl(next);
          load().catch(() => {});
        }}
        onStockReset={load}
      />

      {visibleCats.length > 0 ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <ChipGroup
            label="Category"
            value={activeCatId}
            onChange={setCat}
            options={visibleCats.map((c) => {
              const schedLabels = (c.scheduleIds || [])
                .map((id) => scheduleById.get(id))
                .filter(Boolean);
              return {
                value: c.id,
                label: schedLabels.length > 0 ? `${c.name} · ${schedLabels.join(", ")}` : c.name,
              };
            })}
            className="-mx-4 px-4 sm:mx-0 sm:px-0"
          />
          {activeCat && canEdit ? (
            <Button
              type="button"
              size="sm"
              variant="soft"
              leading={<IconEdit size={14} />}
              onClick={() => openEditCategory(activeCat)}
            >
              {activeCat.scheduleIds?.length
                ? `Schedule (${activeCat.scheduleIds.map((id) => scheduleById.get(id) || "Shift").join(", ")})`
                : "Category schedule: All day"}
            </Button>
          ) : null}
        </div>
      ) : previewMode !== "all" ? (
        <Alert tone="info" className="mb-5">
          No categories are scheduled for this preview window. Switch preview back to{" "}
          <strong>All dishes</strong> or assign categories to a meal schedule.
        </Alert>
      ) : null}

      {items === null ? (
        <SkeletonRows rows={5} height={88} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<IconMenuBook size={26} />}
          title={
            previewMode !== "all"
              ? "Nothing served in this preview window"
              : "Nothing in this category yet"
          }
          action={
            previewMode !== "all" ? (
              <Button variant="soft" onClick={() => setPreviewMode("all")}>
                Show all dishes
              </Button>
            ) : cats.length && canAdd ? (
              <Button variant="soft" onClick={openAdd}>
                Add an item
              </Button>
            ) : undefined
          }
        >
          {previewMode !== "all"
            ? "Guests looking at the menu during this shift will only see dishes assigned to this schedule or All-day."
            : "Add a dish with its price. You can set daily stock, photos, and flavors straight after."}
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {shown.map((item) => {
            const photoCount = item.photos?.length || (item.photoUrl ? 1 : 0);
            const optionCount = item.modifiers.reduce((n, g) => n + g.options.length, 0);
            const rem = item.stockRemaining ?? 0;
            const daily = item.dailyStock ?? 0;
            const lowAt = item.lowStockAt || 3;
            const isLow = Boolean(item.trackStock && rem > 0 && rem <= lowAt);
            const itemSchedNames = (item.scheduleIds || [])
              .map((id) => scheduleById.get(id))
              .filter(Boolean);

            return (
              <li key={item.id} className="dash-row flex-wrap sm:flex-nowrap">
                <button
                  type="button"
                  onClick={() => canEdit && setEditing(item)}
                  disabled={!canEdit}
                  className="flex min-w-0 flex-1 items-center gap-4 text-left disabled:cursor-default"
                >
                  <div className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-[rgba(11,31,51,0.05)] text-slate">
                    {item.photoUrl ? (
                      <img
                        src={item.photoUrl}
                        alt=""
                        width={64}
                        height={64}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <IconImage size={22} />
                    )}
                    {photoCount > 1 ? (
                      <span className="absolute bottom-1 right-1 rounded-full bg-midnight/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        {photoCount}
                      </span>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-heading text-[17px] font-bold leading-6 tracking-tight">
                      {item.name}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="money text-sm">{money(item.price, currency)}</span>
                      {optionCount > 0 ? (
                        <Badge tone="blue">
                          {optionCount} {optionCount === 1 ? "option" : "options"}
                        </Badge>
                      ) : null}
                      {item.trackStock ? (
                        <Badge tone={rem <= 0 ? "red" : isLow ? "amber" : "green"}>
                          {rem <= 0
                            ? `0 / ${daily} · Sold out`
                            : isLow
                              ? `Only ${rem} left`
                              : `${rem} / ${daily} left`}
                        </Badge>
                      ) : item.soldOut ? (
                        <Badge tone="red">Sold out</Badge>
                      ) : null}
                      {itemSchedNames.length > 0 ? (
                        <Badge tone="neutral">
                          <span className="inline-flex items-center gap-1">
                            <IconClock size={11} />
                            {itemSchedNames.join(", ")}
                          </span>
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </button>

                <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
                  {item.trackStock && canSwitch ? (
                    <div className="flex items-center gap-1 rounded-full bg-[rgba(11,31,51,0.05)] p-1">
                      <button
                        type="button"
                        aria-label={`Decrease stock for ${item.name}`}
                        disabled={busy === `${item.id}:stock` || rem <= 0}
                        onClick={() => bumpStock(item, -1)}
                        className="grid h-7 w-7 place-items-center rounded-full bg-white text-midnight shadow-sm transition hover:bg-mist disabled:opacity-40"
                      >
                        <IconMinus size={14} />
                      </button>
                      <span className="min-w-[34px] text-center font-mono text-[13px] font-bold text-midnight">
                        {rem}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase stock for ${item.name}`}
                        disabled={busy === `${item.id}:stock`}
                        onClick={() => bumpStock(item, 1)}
                        className="grid h-7 w-7 place-items-center rounded-full bg-white text-midnight shadow-sm transition hover:bg-mist disabled:opacity-40"
                      >
                        <IconPlus size={14} />
                      </button>
                    </div>
                  ) : null}

                  {canEdit ? (
                    <div className="flex items-center gap-2">
                      <FilePick
                        multiple
                        accept={ACCEPTED_IMAGE_ATTR}
                        label={`Photos for ${item.name}`}
                        leading={
                          busy === item.id + "photo" ? (
                            <span className="u-spinner" aria-hidden="true" />
                          ) : (
                            <IconImage size={16} />
                          )
                        }
                        disabled={busy === item.id + "photo"}
                        onPickMany={(files) => quickPhotos(item, files)}
                      >
                        {photoCount ? "Add photos" : "Photos"}
                      </FilePick>
                      <Button
                        type="button"
                        size="sm"
                        variant="white"
                        onClick={() => setEditing(item)}
                      >
                        Edit &amp; stock
                      </Button>
                    </div>
                  ) : null}

                  {canSwitch ? (
                    <Switch
                      label={<span className="text-sm font-medium">Available</span>}
                      checked={!item.soldOut}
                      disabled={busy === item.id}
                      onChange={() => toggle(item)}
                      className="shrink-0 gap-3"
                    />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Add item sheet */}
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a menu item">
        <form onSubmit={add} className="grid gap-5" noValidate>
          <Field label="Name" error={formErr.name}>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Jollof rice with chicken"
              maxLength={80}
              autoComplete="off"
              data-autofocus
            />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Price" error={formErr.price}>
              <Input
                prefix={currency}
                inputMode="decimal"
                value={form.price}
                onChange={(e) =>
                  setForm({ ...form, price: e.target.value.replace(/[^\d.,]/g, "") })
                }
                placeholder="0.00"
                maxLength={10}
              />
            </Field>
            <Field label="Category">
              <Select
                value={form.categoryId}
                onChange={(v) => setForm({ ...form, categoryId: v })}
                options={cats.map((c) => ({ value: c.id, label: c.name }))}
                sheetTitle="Category"
              />
            </Field>
          </div>
          <Button type="submit" size="lg" block loading={busy === "add"}>
            Add to menu
          </Button>
        </form>
      </Sheet>

      {/* Category & schedule sheet */}
      <Sheet
        open={Boolean(catSheet)}
        onClose={() => setCatSheet(null)}
        title={catSheet?.mode === "edit" ? `Edit ${catSheet.cat.name}` : "Add a category"}
        description="Assign this category to Breakfast, Lunch, Dinner, or leave it All day."
      >
        <form onSubmit={saveCategory} className="grid gap-5" noValidate>
          <Field label="Category name">
            <Input
              value={catForm.name}
              onChange={(e) => setCatForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Breakfast Bowls, Grill, Drinks"
              maxLength={50}
              data-autofocus
            />
          </Field>

          <div>
            <p className="u-label">When is this category served?</p>
            <p className="u-hint mb-2.5">
              {schedules.length === 0
                ? "Add meal schedules in the Menu Control bar above to switch categories by time of day."
                : "Choose All day or pick one or more meal schedules."}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setCatForm((p) => ({ ...p, scheduleIds: [] }))}
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
                  catForm.scheduleIds.length === 0
                    ? "bg-midnight text-white"
                    : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.1)]"
                }`}
              >
                All day
              </button>
              {schedules.map((sc) => {
                const picked = catForm.scheduleIds.includes(sc.id);
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() =>
                      setCatForm((p) => ({
                        ...p,
                        scheduleIds: p.scheduleIds.includes(sc.id)
                          ? p.scheduleIds.filter((id) => id !== sc.id)
                          : [...p.scheduleIds, sc.id],
                      }))
                    }
                    className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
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

          <Button
            type="submit"
            size="lg"
            block
            loading={busy === "cat"}
            leading={<IconCheck size={18} />}
          >
            {catSheet?.mode === "edit" ? "Save category" : "Create category"}
          </Button>
        </form>
      </Sheet>

      <ItemEditorSheet
        item={editing}
        cats={cats}
        schedules={schedules}
        currency={currency}
        onClose={() => setEditing(null)}
        onSaved={(updated) => {
          setItems((prev) => (prev ? prev.map((x) => (x.id === updated.id ? updated : x)) : prev));
          setEditing(updated);
        }}
      />
    </>
  );
}
