"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import { ItemEditorSheet, type MenuCat, type MenuItem } from "@/components/menu/ItemEditorSheet";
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
import { IconImage, IconMenuBook, IconPlus } from "@/components/ui/icons";
import { money } from "@/lib/format";
import { useAccess } from "@/lib/rbac";
import { ACCEPTED_IMAGE_ATTR, optimizeImageFile } from "@/lib/image";

export default function MenuManager() {
  const toast = useToast();
  const currency = useCurrency();
  const [cats, setCats] = useState<MenuCat[]>([]);
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [cat, setCat] = useState("");
  const [err, setErr] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [form, setForm] = useState({ name: "", price: "", categoryId: "" });
  const [formErr, setFormErr] = useState<{ name?: string; price?: string }>({});
  const [busy, setBusy] = useState("");
  const { can, canAny } = useAccess();
  const canAdd = can("menu.create");
  const canEdit = can("menu.update");
  const canSwitch = canAny("menu.availability", "menu.update");

  async function load() {
    const [c, i] = await Promise.all([
      staffApi<MenuCat[]>("/api/categories"),
      staffApi<MenuItem[]>("/api/items"),
    ]);
    setCats(c);
    setItems(i);
    setCat((cur) => cur || c[0]?.id || "");
  }
  useEffect(() => {
    load().catch((e) => {
      setErr(errText(e));
      setItems([]);
    });
  }, []);

  async function toggle(item: MenuItem) {
    setBusy(item.id);
    try {
      // Its own endpoint, so kitchen staff can switch dishes off without menu editing rights.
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

  function openAdd() {
    setForm({ name: "", price: "", categoryId: cat || cats[0]?.id || "" });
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
      toast.success(`${form.name.trim()} is on the menu. Add photos or flavors now.`);
    } catch (e) {
      setFormErr({ name: errText(e) });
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

  const shown = (items || []).filter((i) => !cat || i.categoryId === cat);
  const soldOut = (items || []).filter((i) => i.soldOut).length;

  return (
    <>
      <PageHeader
        title="Menu"
        description={
          soldOut
            ? `${soldOut} ${soldOut === 1 ? "item is" : "items are"} sold out for today.`
            : "Prices, photo galleries, flavors, and availability. Changes show on every table at once."
        }
        actions={
          canAdd ? (
            <Button leading={<IconPlus size={18} />} onClick={openAdd} disabled={!cats.length}>
              Add item
            </Button>
          ) : undefined
        }
      />
      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}

      {cats.length > 0 ? (
        <ChipGroup
          label="Category"
          value={cat}
          onChange={setCat}
          options={cats.map((c) => ({ value: c.id, label: c.name }))}
          className="-mx-4 mb-5 px-4 sm:mx-0 sm:px-0"
        />
      ) : null}

      {items === null ? (
        <SkeletonRows rows={5} height={88} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<IconMenuBook size={26} />}
          title="Nothing in this category yet"
          action={
            cats.length && canAdd ? (
              <Button variant="soft" onClick={openAdd}>
                Add an item
              </Button>
            ) : undefined
          }
        >
          Add a dish with its price. You can add photos and flavors straight after.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {shown.map((item) => {
            const photoCount = item.photos?.length || (item.photoUrl ? 1 : 0);
            const optionCount = item.modifiers.reduce((n, g) => n + g.options.length, 0);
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
                      {item.soldOut ? <Badge tone="red">Sold out</Badge> : null}
                    </div>
                  </div>
                </button>
                <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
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
                        Edit &amp; flavors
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

      <ItemEditorSheet
        item={editing}
        cats={cats}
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
