"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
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

type Cat = { id: string; name: string; sort: number };
type Item = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  soldOut: boolean;
  photoUrl: string;
  active: boolean;
};

export default function MenuManager() {
  const toast = useToast();
  const currency = useCurrency();
  const [cats, setCats] = useState<Cat[]>([]);
  const [items, setItems] = useState<Item[] | null>(null);
  const [cat, setCat] = useState("");
  const [err, setErr] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", price: "", categoryId: "" });
  const [formErr, setFormErr] = useState<{ name?: string; price?: string }>({});
  const [busy, setBusy] = useState("");

  async function load() {
    const [c, i] = await Promise.all([
      staffApi<Cat[]>("/api/categories"),
      staffApi<Item[]>("/api/items"),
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

  async function toggle(item: Item) {
    setBusy(item.id);
    try {
      await staffApi(`/api/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ ...item, soldOut: !item.soldOut, active: true }),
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
      await staffApi("/api/items", {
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
      toast.success(`${form.name.trim()} is on the menu.`);
    } catch (e) {
      setFormErr({ name: errText(e) });
    } finally {
      setBusy("");
    }
  }

  async function photo(item: Item, file: File) {
    if (file.size > 8 * 1024 * 1024)
      return toast.error("That photo is over 8 MB. Try a smaller one.");
    setBusy(item.id + "photo");
    try {
      const body = new FormData();
      body.append("file", file);
      await staffApi(`/api/items/${item.id}/photo`, { method: "POST", body });
      await load();
      toast.success(`New photo for ${item.name}.`);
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
            : "Prices, photos and what's sold out for today. Changes show on every table at once."
        }
        actions={
          <Button leading={<IconPlus size={18} />} onClick={openAdd} disabled={!cats.length}>
            Add item
          </Button>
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
            cats.length ? (
              <Button variant="soft" onClick={openAdd}>
                Add an item
              </Button>
            ) : undefined
          }
        >
          Add a dish with its price. You can add a photo straight after.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {shown.map((item) => (
            <li key={item.id} className="dash-row flex-wrap sm:flex-nowrap">
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-[rgba(11,31,51,0.05)] text-slate">
                  {item.photoUrl ? (
                    <img
                      src={item.photoUrl}
                      alt=""
                      width={64}
                      height={64}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <IconImage size={22} />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate font-heading text-[17px] font-bold leading-6 tracking-tight">
                    {item.name}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="money text-sm">{money(item.price, currency)}</span>
                    {item.soldOut ? <Badge tone="red">Sold out</Badge> : null}
                  </div>
                </div>
              </div>
              <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end">
                <FilePick
                  accept="image/*"
                  label={`Photo for ${item.name}`}
                  leading={
                    busy === item.id + "photo" ? (
                      <span className="u-spinner" aria-hidden="true" />
                    ) : (
                      <IconImage size={18} />
                    )
                  }
                  disabled={busy === item.id + "photo"}
                  onPick={(f) => photo(item, f)}
                >
                  {item.photoUrl ? "Change photo" : "Add photo"}
                </FilePick>
                <Switch
                  label={<span className="text-sm font-medium">Available</span>}
                  checked={!item.soldOut}
                  disabled={busy === item.id}
                  onChange={() => toggle(item)}
                  className="shrink-0 gap-3"
                />
              </div>
            </li>
          ))}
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
    </>
  );
}
