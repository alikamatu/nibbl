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
  Segmented,
  Select,
  Stepper,
  Textarea,
  useToast,
} from "@/components/ui";
import {
  IconCheck,
  IconDownload,
  IconEdit,
  IconExternal,
  IconImage,
  IconPlus,
  IconSend,
  IconTables,
  IconX,
} from "@/components/ui/icons";
import { billingApi, isPlanLimitError, type BillingOverview, type PlanId } from "@/lib/billing";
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
  invitePending?: boolean;
};

/* ---------- Step 7: First tables ---------- */

const TABLE_PREFIX_PRESETS = [
  { label: "T1, T2…", value: "T" },
  { label: "Table 1…", value: "Table " },
  { label: "Patio 1…", value: "Patio " },
  { label: "Booth 1…", value: "Booth " },
  { label: "VIP 1…", value: "VIP " },
];

function parseTableNames(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export function TablesStep({
  tables,
  plan = "starter",
  canSwitchTrial = false,
  onPlanBumped,
  onCreated,
}: {
  tables: CreatedTable[];
  plan?: PlanId;
  canSwitchTrial?: boolean;
  onPlanBumped?: (updated: BillingOverview) => void;
  onCreated: (all: CreatedTable[]) => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<"numbered" | "custom">("numbered");
  const [prefix, setPrefix] = useState("T");
  const [count, setCount] = useState(8);
  const [customNames, setCustomNames] = useState("");
  const [seats, setSeats] = useState(4);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [hitLimit, setHitLimit] = useState(false);
  const [bumping, setBumping] = useState(false);
  const [downloading, setDownloading] = useState("");

  // Inline rename / edit state for created tables
  const [editingId, setEditingId] = useState("");
  const [editLabel, setEditLabel] = useState("");
  const [editSeats, setEditSeats] = useState(4);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editErr, setEditErr] = useState("");

  const activePrefix = prefix.trim() ? prefix.replace(/^\s+/, "") : "T";
  const parsedNames = parseTableNames(customNames);

  async function createTables() {
    setErr("");
    setHitLimit(false);
    if (mode === "custom") {
      if (parsedNames.length === 0) {
        setErr("Enter at least one table name, like Patio 1 or VIP Lounge.");
        return;
      }
      if (parsedNames.length > 100) {
        setErr("Add up to 100 tables at a time.");
        return;
      }
      const tooLong = parsedNames.find((n) => n.length > 40);
      if (tooLong) {
        setErr(`Keep table names under 40 characters ("${tooLong.slice(0, 20)}…").`);
        return;
      }
    }
    setBusy(true);
    try {
      const payload =
        mode === "custom" ? { labels: parsedNames, seats } : { count, seats, prefix: activePrefix };
      const created = await staffApi<CreatedTable[]>("/api/tables/bulk", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const all = await staffApi<CreatedTable[]>("/api/tables");
      onCreated(all);
      if (mode === "custom") setCustomNames("");
      const n = created.length;
      toast.success(`Created ${n} ${n === 1 ? "table" : "tables"} with QR cards.`);
    } catch (e) {
      setErr(errText(e));
      if (isPlanLimitError(e)) setHitLimit(true);
    } finally {
      setBusy(false);
    }
  }

  async function bumpTrialForTables() {
    const nextPlan: PlanId = plan === "starter" ? "growth" : "pro";
    setBumping(true);
    try {
      const updated = await billingApi.switchTrialPlan(nextPlan, "monthly");
      onPlanBumped?.(updated);
      setErr("");
      setHitLimit(false);
      toast.success(
        `Switched your 30-day free trial to ${updated.planName} (up to ${updated.usage.maxTables} tables).`
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBumping(false);
    }
  }

  function startRename(t: CreatedTable) {
    setEditingId(t.id);
    setEditLabel(t.label);
    setEditSeats(t.seats || 4);
    setEditErr("");
  }

  function cancelRename() {
    setEditingId("");
    setEditErr("");
  }

  async function saveRename(e: React.FormEvent, t: CreatedTable) {
    e.preventDefault();
    const label = editLabel.trim();
    if (!label) {
      setEditErr("Give the table a name.");
      return;
    }
    if (label.length > 40) {
      setEditErr("Keep the table name under 40 characters.");
      return;
    }
    setSavingEdit(true);
    setEditErr("");
    try {
      const updated = await staffApi<CreatedTable>(`/api/tables/${t.id}`, {
        method: "PATCH",
        body: JSON.stringify({ label, seats: editSeats }),
      });
      onCreated(
        tables.map((row) =>
          row.id === t.id ? { ...row, label: updated.label, seats: updated.seats } : row
        )
      );
      setEditingId("");
      toast.success(`Updated to "${updated.label}".`);
    } catch (e) {
      setEditErr(errText(e));
    } finally {
      setSavingEdit(false);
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
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="u-label">Create &amp; name your tables</p>
            <p className="u-hint">
              Number them in bulk with your own prefix, or type custom names — you can rename any
              table anytime.
            </p>
          </div>
          <Segmented
            label="Table creation mode"
            size="sm"
            value={mode}
            onChange={(v) => {
              setMode(v);
              setErr("");
            }}
            options={[
              { value: "numbered", label: "Numbered" },
              { value: "custom", label: "Custom names" },
            ]}
          />
        </div>

        {mode === "numbered" ? (
          <>
            <Field
              label="Naming prefix"
              hint={
                count === 1
                  ? `Will create ${activePrefix}1.`
                  : `Will create ${activePrefix}1, ${activePrefix}2 … ${activePrefix}${count}.`
              }
            >
              <div className="grid gap-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {TABLE_PREFIX_PRESETS.map((p) => {
                    const active = prefix === p.value;
                    return (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setPrefix(p.value)}
                        className={`h-8 rounded-full px-3 text-xs font-semibold transition ${
                          active
                            ? "bg-midnight text-white"
                            : "bg-[rgba(11,31,51,0.05)] text-midnight hover:bg-[rgba(11,31,51,0.09)]"
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
                <Input
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  placeholder="T, Table , Patio , Booth …"
                  maxLength={24}
                  autoComplete="off"
                />
              </div>
            </Field>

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
                <Stepper
                  label="Number of tables"
                  value={count}
                  min={1}
                  max={100}
                  onChange={setCount}
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-[15px] font-semibold">Seats per table</p>
                  <p className="text-[13px] text-slate">You can edit any table later</p>
                </div>
                <Stepper
                  label="Seats per table"
                  value={seats}
                  min={1}
                  max={30}
                  onChange={setSeats}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <Field
              label="Table names"
              hint="Enter one name, or separate multiple names with commas or new lines."
              aside={
                parsedNames.length > 0 ? (
                  <Badge tone="blue">
                    {parsedNames.length} {parsedNames.length === 1 ? "table" : "tables"}
                  </Badge>
                ) : null
              }
            >
              <Textarea
                rows={4}
                value={customNames}
                onChange={(e) => setCustomNames(e.target.value)}
                placeholder={"Patio 1, Patio 2, Window Booth, VIP Lounge"}
              />
            </Field>

            {parsedNames.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {parsedNames.slice(0, 12).map((name) => (
                  <span
                    key={name}
                    className="rounded-full bg-[rgba(11,31,51,0.06)] px-2.5 py-1 text-xs font-semibold text-midnight"
                  >
                    {name}
                  </span>
                ))}
                {parsedNames.length > 12 ? (
                  <span className="rounded-full bg-[rgba(11,31,51,0.06)] px-2.5 py-1 text-xs font-medium text-slate">
                    +{parsedNames.length - 12} more
                  </span>
                ) : null}
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-4 border-t border-[rgba(11,31,51,0.06)] pt-4">
              <div>
                <p className="text-[15px] font-semibold">Seats per table</p>
                <p className="text-[13px] text-slate">You can edit seats per table below</p>
              </div>
              <Stepper label="Seats per table" value={seats} min={1} max={30} onChange={setSeats} />
            </div>
          </>
        )}

        {err ? <Alert tone="error">{err}</Alert> : null}
        {hitLimit && canSwitchTrial && plan !== "pro" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-[#f4f7ff] p-3.5 text-[13.5px]">
            <span className="text-midnight">
              Need more tables? Switch your free trial to{" "}
              <strong>{plan === "starter" ? "Growth (70 tables)" : "Pro (200 tables)"}</strong> — no
              card needed.
            </span>
            <Button
              type="button"
              size="sm"
              variant="primary"
              loading={bumping}
              onClick={bumpTrialForTables}
            >
              Switch trial to {plan === "starter" ? "Growth" : "Pro"}
            </Button>
          </div>
        ) : null}

        <Button
          type="button"
          variant="dark"
          size="lg"
          block
          loading={busy}
          leading={<IconTables size={18} />}
          onClick={createTables}
        >
          {mode === "custom"
            ? parsedNames.length > 0
              ? `Create ${parsedNames.length} ${parsedNames.length === 1 ? "table" : "tables"}`
              : "Create named tables"
            : tables.length > 0
              ? `Add ${count} more (${activePrefix}…)`
              : count === 1
                ? `Create ${activePrefix}1`
                : `Create ${activePrefix}1 – ${activePrefix}${count}`}
        </Button>
      </section>

      {tables.length > 0 ? (
        <section className="u-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-[rgba(11,31,51,0.06)] px-5 py-4">
            <div>
              <p className="font-heading text-[17px] font-bold">
                {tables.length} {tables.length === 1 ? "table" : "tables"} ready
              </p>
              <p className="text-[13px] text-slate">
                Rename any table, preview its menu, or download the QR card PDF
              </p>
            </div>
            <Badge tone="green">Ready</Badge>
          </div>
          <ul className="dash-list max-h-[360px] overflow-y-auto">
            {tables.map((t) =>
              editingId === t.id ? (
                <li key={t.id} className="px-5 py-3.5">
                  <form
                    onSubmit={(e) => saveRename(e, t)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") cancelRename();
                    }}
                    className="grid gap-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        placeholder="Table name"
                        maxLength={40}
                        size="sm"
                        wrapClassName="min-w-[160px] flex-1"
                        autoFocus
                        aria-label={`Rename ${t.label}`}
                      />
                      <Stepper
                        label="Seats"
                        value={editSeats}
                        min={1}
                        max={30}
                        onChange={setEditSeats}
                      />
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="submit"
                          size="sm"
                          variant="dark"
                          loading={savingEdit}
                          leading={<IconCheck size={14} />}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="soft"
                          disabled={savingEdit}
                          onClick={cancelRename}
                          aria-label="Cancel rename"
                        >
                          <IconX size={14} />
                        </Button>
                      </div>
                    </div>
                    {editErr ? (
                      <p className="text-xs font-medium text-[#B91C1C]">{editErr}</p>
                    ) : null}
                  </form>
                </li>
              ) : (
                <li key={t.id} className="dash-row">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-heading text-[16px] font-bold">{t.label}</p>
                    <p className="text-[13px] text-slate">{t.seats} seats</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="soft"
                    leading={<IconEdit size={14} />}
                    onClick={() => startRename(t)}
                  >
                    Rename
                  </Button>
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
              )
            )}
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
  plan = "starter",
  canSwitchTrial = false,
  onPlanBumped,
  onAdded,
}: {
  staff: StaffMember[];
  plan?: PlanId;
  canSwitchTrial?: boolean;
  onPlanBumped?: (updated: BillingOverview) => void;
  onAdded: (all: StaffMember[]) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("manager");
  const [busy, setBusy] = useState(false);
  const [resendingId, setResendingId] = useState("");
  const [devLink, setDevLink] = useState<{ email: string; url: string } | null>(null);
  const [err, setErr] = useState("");
  const [hitLimit, setHitLimit] = useState(false);
  const [bumping, setBumping] = useState(false);

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setHitLimit(false);
    if (!name.trim() || !email.trim()) {
      setErr("Add a name and an email address.");
      return;
    }
    setBusy(true);
    try {
      const created = await staffApi<StaffMember & { devLink?: string }>("/api/staff", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          role,
        }),
      });
      onAdded([...staff, created]);
      setName("");
      setEmail("");
      if (created.devLink) {
        setDevLink({ email: created.email, url: created.devLink });
      }
      toast.success(`Invitation emailed to ${created.email}.`);
    } catch (e) {
      setErr(errText(e));
      if (isPlanLimitError(e)) setHitLimit(true);
    } finally {
      setBusy(false);
    }
  }

  async function bumpTrialForStaff() {
    const nextPlan: PlanId = plan === "starter" ? "growth" : "pro";
    setBumping(true);
    try {
      const updated = await billingApi.switchTrialPlan(nextPlan, "monthly");
      onPlanBumped?.(updated);
      setErr("");
      setHitLimit(false);
      toast.success(
        `Switched your 30-day free trial to ${updated.planName} (up to ${updated.usage.maxStaff} staff logins).`
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBumping(false);
    }
  }

  async function resend(member: StaffMember) {
    setResendingId(member.id);
    try {
      const res = await staffApi<StaffMember & { devLink?: string }>(
        `/api/staff/${member.id}/resend-invite`,
        { method: "POST", body: "{}" }
      );
      if (res.devLink) {
        setDevLink({ email: res.email, url: res.devLink });
      }
      toast.success(`Fresh invitation sent to ${member.email}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setResendingId("");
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

        <Field
          label="Email"
          hint="We'll email them a branded invite link (valid 7 days) so they can choose their own password."
        >
          <Input
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="kofi@restaurant.com"
            autoCapitalize="none"
          />
        </Field>

        {err ? <Alert tone="error">{err}</Alert> : null}
        {hitLimit && canSwitchTrial && plan !== "pro" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-[#f4f7ff] p-3.5 text-[13.5px]">
            <span className="text-midnight">
              Need more staff logins? Switch your free trial to{" "}
              <strong>{plan === "starter" ? "Growth (15 staff)" : "Pro (50 staff)"}</strong> — no
              card needed.
            </span>
            <Button
              type="button"
              size="sm"
              variant="primary"
              loading={bumping}
              onClick={bumpTrialForStaff}
            >
              Switch trial to {plan === "starter" ? "Growth" : "Pro"}
            </Button>
          </div>
        ) : null}

        <Button
          type="submit"
          variant="dark"
          size="lg"
          block
          loading={busy}
          leading={<IconSend size={17} />}
        >
          Send invite
        </Button>
      </form>

      {devLink ? (
        <div className="rounded-[20px] bg-midnight p-4 text-white">
          <div className="flex items-start justify-between gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-lime">
              Development invite link · {devLink.email}
            </p>
            <button
              type="button"
              aria-label="Dismiss invite link"
              onClick={() => setDevLink(null)}
              className="text-white/70 hover:text-white"
            >
              <IconX size={15} />
            </button>
          </div>
          <p className="mt-2 break-all rounded-[10px] bg-white/10 px-2.5 py-1.5 font-mono text-[12px] text-white/90">
            {devLink.url}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="lime"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(devLink.url)
                  .then(() => toast.success("Invite link copied."));
              }}
            >
              Copy link
            </Button>
            <a
              href={devLink.url.replace(/^https?:\/\/[^/]+/, "")}
              target="_blank"
              rel="noreferrer"
              className="u-btn u-btn-sm bg-white/15 text-white hover:bg-white/25"
            >
              <span>Open link</span>
              <IconExternal size={14} />
            </a>
          </div>
        </div>
      ) : null}

      {teammates.length > 0 ? (
        <section className="u-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-[rgba(11,31,51,0.06)] px-5 py-4">
            <p className="font-heading text-[17px] font-bold">
              {teammates.length} {teammates.length === 1 ? "person" : "people"} invited
            </p>
            <Badge tone="green">
              <IconCheck size={13} /> Team
            </Badge>
          </div>
          <ul className="dash-list">
            {teammates.map((m) => (
              <li key={m.id} className="dash-row">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{m.name}</p>
                  <p className="truncate text-[13px] text-slate">{m.email}</p>
                </div>
                {m.invitePending ? (
                  <>
                    <Badge tone="amber">Pending</Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="soft"
                      loading={resendingId === m.id}
                      onClick={() => resend(m)}
                    >
                      Resend
                    </Button>
                  </>
                ) : null}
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
