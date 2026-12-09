"use client";

import { useEffect, useState } from "react";
import { downloadFile, errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  Field,
  FilePick,
  Input,
  PasswordInput,
  Select,
  Stepper,
  useToast,
} from "@/components/ui";
import {
  IconCheck,
  IconDownload,
  IconExternal,
  IconImage,
  IconPlus,
  IconStaff,
  IconTables,
} from "@/components/ui/icons";
import { API, money } from "@/lib/format";
import { ACCEPTED_IMAGE_ATTR, optimizeImageFile } from "@/lib/image";

export type CreatedTable = {
  id: string;
  label: string;
  token: string;
  seats: number;
};

export type CreatedCategory = { id: string; name: string };
export type CreatedItem = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  photoUrl?: string;
  photos?: { id: string; url: string }[];
};
export type StaffMember = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
};

/* ---------- Step 7: First tables ---------- */

export function TablesStep({
  tables,
  onCreated,
}: {
  tables: CreatedTable[];
  onCreated: (all: CreatedTable[]) => void;
}) {
  const toast = useToast();
  const [count, setCount] = useState(8);
  const [seats, setSeats] = useState(4);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [downloading, setDownloading] = useState("");

  async function createBulk() {
    setBusy(true);
    setErr("");
    try {
      await staffApi<CreatedTable[]>("/api/tables/bulk", {
        method: "POST",
        body: JSON.stringify({ count, seats }),
      });
      const all = await staffApi<CreatedTable[]>("/api/tables");
      onCreated(all);
      toast.success(`Created ${count} ${count === 1 ? "table" : "tables"} with QR cards.`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function downloadCard(t: CreatedTable) {
    setDownloading(t.id);
    try {
      await downloadFile(`${API}/api/tables/${t.id}/card.pdf`, `${t.label}-qr-card.pdf`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setDownloading("");
    }
  }

  return (
    <div className="grid gap-5">
      <section className="u-surface u-surface-pad grid gap-5">
        <div>
          <p className="u-label">How many tables?</p>
          <p className="u-hint">
            We&apos;ll create numbered tables (T1, T2, …) with printable QR cards straight away.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {[4, 8, 12, 20].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setCount(n)}
              className={`h-10 rounded-full px-4 text-sm font-semibold transition ${
                count === n
                  ? "bg-midnight text-white"
                  : "bg-[rgba(11,31,51,0.05)] text-midnight hover:bg-[rgba(11,31,51,0.09)]"
              }`}
            >
              {n} tables
            </button>
          ))}
        </div>

        <div className="grid gap-4 border-t border-[rgba(11,31,51,0.06)] pt-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-[15px] font-semibold">Number of tables</p>
              <p className="text-[13px] text-slate">Add up to 100 at a time</p>
            </div>
            <Stepper label="Number of tables" value={count} min={1} max={100} onChange={setCount} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-[15px] font-semibold">Seats per table</p>
              <p className="text-[13px] text-slate">You can edit any table later</p>
            </div>
            <Stepper label="Seats per table" value={seats} min={1} max={30} onChange={setSeats} />
          </div>
        </div>

        {err ? <Alert tone="error">{err}</Alert> : null}

        <Button
          type="button"
          variant="dark"
          size="lg"
          block
          loading={busy}
          leading={<IconTables size={18} />}
          onClick={createBulk}
        >
          {tables.length > 0
            ? `Add ${count} more ${count === 1 ? "table" : "tables"}`
            : `Create T1 – T${count}`}
        </Button>
      </section>

      {tables.length > 0 ? (
        <section className="u-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-[rgba(11,31,51,0.06)] px-5 py-4">
            <div>
              <p className="font-heading text-[17px] font-bold">
                {tables.length} {tables.length === 1 ? "table" : "tables"} ready
              </p>
              <p className="text-[13px] text-slate">Download any QR card PDF or preview the menu</p>
            </div>
            <Badge tone="green">Ready</Badge>
          </div>
          <ul className="dash-list max-h-[300px] overflow-y-auto">
            {tables.map((t) => (
              <li key={t.id} className="dash-row">
                <div className="min-w-0 flex-1">
                  <p className="font-heading text-[16px] font-bold">{t.label}</p>
                  <p className="text-[13px] text-slate">{t.seats} seats</p>
                </div>
                <a
                  href={`/t/${t.token}`}
                  target="_blank"
                  rel="noreferrer"
                  className="u-btn u-btn-soft u-btn-sm"
                >
                  <IconExternal size={15} />
                  <span>Preview</span>
                </a>
                <Button
                  type="button"
                  size="sm"
                  variant="lime"
                  loading={downloading === t.id}
                  leading={<IconDownload size={15} />}
                  onClick={() => downloadCard(t)}
                >
                  QR PDF
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/* ---------- Step 8: First menu items ---------- */

export function MenuStep({
  currency,
  categories,
  items,
  onUpdated,
}: {
  currency: string;
  categories: CreatedCategory[];
  items: CreatedItem[];
  onUpdated: (cats: CreatedCategory[], items: CreatedItem[]) => void;
}) {
  const toast = useToast();
  const [catName, setCatName] = useState(categories[0]?.name || "Mains");
  const [selectedCatId, setSelectedCatId] = useState(categories[0]?.id || "");
  const [dishName, setDishName] = useState("");
  const [price, setPrice] = useState("");
  const [desc, setDesc] = useState("");
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploadingId, setUploadingId] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!selectedCatId && categories[0]) {
      setSelectedCatId(categories[0].id);
      setCatName(categories[0].name);
    }
  }, [categories, selectedCatId]);

  async function addDish(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const trimmedCat = catName.trim();
    const trimmedDish = dishName.trim();
    const amount = Math.round(Number(price.replace(",", ".")) * 100);
    if (!selectedCatId && !trimmedCat) {
      setErr("Add a category name, like Mains or Drinks.");
      return;
    }
    if (!trimmedDish) {
      setErr("Add a dish name.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setErr("Enter a valid price above 0.");
      return;
    }
    setBusy(true);
    try {
      let cid = selectedCatId;
      let nextCats = categories;
      if (!cid || (trimmedCat && !categories.some((c) => c.id === cid))) {
        const existing = categories.find((c) => c.name.toLowerCase() === trimmedCat.toLowerCase());
        if (existing) {
          cid = existing.id;
        } else {
          const created = await staffApi<CreatedCategory>("/api/categories", {
            method: "POST",
            body: JSON.stringify({ name: trimmedCat, sort: categories.length + 1, active: true }),
          });
          cid = created.id;
          nextCats = [...categories, created];
        }
        setSelectedCatId(cid);
      }

      let createdItem = await staffApi<CreatedItem>("/api/items", {
        method: "POST",
        body: JSON.stringify({
          categoryId: cid,
          name: trimmedDish,
          description: desc.trim(),
          price: amount,
          soldOut: false,
          modifiers: [],
          sort: items.length + 1,
          active: true,
        }),
      });
      for (const file of queuedFiles.slice(0, 6)) {
        const optimized = await optimizeImageFile(file, {
          minWidth: 64,
          minHeight: 64,
          maxWidth: 1000,
          maxHeight: 1000,
          quality: 0.82,
        });
        const body = new FormData();
        body.append("file", optimized.blob, optimized.filename);
        createdItem = await staffApi<CreatedItem>(`/api/items/${createdItem.id}/photos`, {
          method: "POST",
          body,
        });
      }
      onUpdated(nextCats, [...items, createdItem]);
      setDishName("");
      setPrice("");
      setDesc("");
      setQueuedFiles([]);
      toast.success(`Added ${trimmedDish}.`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function addPhotosToExisting(item: CreatedItem, files: File[]) {
    if (!files.length) return;
    setUploadingId(item.id);
    try {
      let latest = item;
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
        latest = await staffApi<CreatedItem>(`/api/items/${item.id}/photos`, {
          method: "POST",
          body,
        });
      }
      onUpdated(
        categories,
        items.map((x) => (x.id === latest.id ? latest : x))
      );
      toast.success(`Added photo for ${item.name}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setUploadingId("");
    }
  }

  const catLookup = (id: string) => categories.find((c) => c.id === id)?.name || "";

  return (
    <div className="grid gap-5">
      <form onSubmit={addDish} className="u-surface u-surface-pad grid gap-4" noValidate>
        {categories.length > 0 ? (
          <div className="grid gap-2">
            <p className="u-label">Category</p>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedCatId(c.id);
                    setCatName(c.name);
                  }}
                  className={`h-9 rounded-full px-3.5 text-sm font-semibold transition ${
                    selectedCatId === c.id
                      ? "bg-midnight text-white"
                      : "bg-[rgba(11,31,51,0.05)] text-midnight"
                  }`}
                >
                  {c.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setSelectedCatId("");
                  setCatName("");
                }}
                className={`h-9 rounded-full px-3.5 text-sm font-semibold transition ${
                  selectedCatId === ""
                    ? "bg-scan text-white"
                    : "bg-[rgba(46,91,255,0.08)] text-scan"
                }`}
              >
                + New category
              </button>
            </div>
          </div>
        ) : null}

        {!selectedCatId ? (
          <Field label="Category name" hint="For example: Mains, Grills, Starters, Drinks.">
            <Input
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="Mains"
              maxLength={60}
            />
          </Field>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
          <Field label="Dish name">
            <Input
              value={dishName}
              onChange={(e) => setDishName(e.target.value)}
              placeholder="Jollof rice & grilled chicken"
              maxLength={80}
            />
          </Field>
          <Field label={`Price (${currency})`}>
            <Input
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, ""))}
              placeholder="65.00"
              maxLength={10}
            />
          </Field>
        </div>

        <Field label="Short description" optional>
          <Input
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="Smoky party jollof with spiced chicken and shito"
            maxLength={140}
          />
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <FilePick
            multiple
            accept={ACCEPTED_IMAGE_ATTR}
            variant="soft"
            size="sm"
            leading={<IconImage size={16} />}
            onPickMany={(files) => setQueuedFiles(files.slice(0, 6))}
          >
            {queuedFiles.length
              ? `${queuedFiles.length} ${queuedFiles.length === 1 ? "photo" : "photos"} selected`
              : "Add dish photos (optional)"}
          </FilePick>
          {queuedFiles.length ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => setQueuedFiles([])}>
              Clear
            </Button>
          ) : null}
        </div>

        {err ? <Alert tone="error">{err}</Alert> : null}

        <Button
          type="submit"
          variant="dark"
          size="lg"
          block
          loading={busy}
          leading={<IconPlus size={18} />}
        >
          Add dish to menu
        </Button>
      </form>

      {items.length > 0 ? (
        <section className="u-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-[rgba(11,31,51,0.06)] px-5 py-4">
            <p className="font-heading text-[17px] font-bold">
              {items.length} {items.length === 1 ? "dish" : "dishes"} added
            </p>
            <Badge tone="green">On menu</Badge>
          </div>
          <ul className="dash-list">
            {items.map((item) => (
              <li key={item.id} className="dash-row">
                <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-[#eef2f7] text-slate">
                  {item.photoUrl ? (
                    <img
                      src={item.photoUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <IconImage size={18} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{item.name}</p>
                  <p className="truncate text-[13px] text-slate">
                    {[catLookup(item.categoryId), item.description].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <FilePick
                    multiple
                    accept={ACCEPTED_IMAGE_ATTR}
                    size="sm"
                    variant="soft"
                    disabled={uploadingId === item.id}
                    onPickMany={(files) => addPhotosToExisting(item, files)}
                  >
                    {uploadingId === item.id ? "…" : item.photoUrl ? "+ Photo" : "Photo"}
                  </FilePick>
                  <span className="money text-[15px] font-semibold">
                    {money(item.price, currency)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/* ---------- Step 9: Invite staff ---------- */

const roleOptions = [
  { value: "manager", label: "Manager — menu, coupons, customers, analytics" },
  { value: "waiter", label: "Waiter — floor orders, calls, counter payment" },
  { value: "kitchen", label: "Kitchen — preparing & ready order board" },
];

export function StaffStep({
  staff,
  onAdded,
}: {
  staff: StaffMember[];
  onAdded: (all: StaffMember[]) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("manager");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!name.trim() || !email.trim()) {
      setErr("Add a name and an email address.");
      return;
    }
    if (password.length < 8) {
      setErr("Use a temporary password of at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      const created = await staffApi<StaffMember>("/api/staff", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          role,
          password,
        }),
      });
      onAdded([...staff, created]);
      setName("");
      setEmail("");
      setPassword("");
      toast.success(`${created.name} added as ${created.role}.`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const teammates = staff.filter((s) => s.role !== "owner");

  return (
    <div className="grid gap-5">
      <form onSubmit={addMember} className="u-surface u-surface-pad grid gap-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Kofi Boateng"
              maxLength={80}
            />
          </Field>
          <Field label="Role">
            <Select
              value={role}
              onChange={setRole}
              options={roleOptions}
              sheetTitle="Choose a role"
            />
          </Field>
        </div>

        <Field label="Email">
          <Input
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="kofi@restaurant.com"
            autoCapitalize="none"
          />
        </Field>

        <Field label="Temporary password" hint="At least 8 characters. They can reset it anytime.">
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            maxLength={72}
          />
        </Field>

        {err ? <Alert tone="error">{err}</Alert> : null}

        <Button
          type="submit"
          variant="dark"
          size="lg"
          block
          loading={busy}
          leading={<IconStaff size={18} />}
        >
          Add team member
        </Button>
      </form>

      {teammates.length > 0 ? (
        <section className="u-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-[rgba(11,31,51,0.06)] px-5 py-4">
            <p className="font-heading text-[17px] font-bold">
              {teammates.length} {teammates.length === 1 ? "person" : "people"} invited
            </p>
            <Badge tone="green">
              <IconCheck size={13} /> Active
            </Badge>
          </div>
          <ul className="dash-list">
            {teammates.map((m) => (
              <li key={m.id} className="dash-row">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{m.name}</p>
                  <p className="truncate text-[13px] text-slate">{m.email}</p>
                </div>
                <Badge tone="blue">
                  <span className="capitalize">{m.role}</span>
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
