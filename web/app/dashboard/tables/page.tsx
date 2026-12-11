"use client";

import { useEffect, useState } from "react";
import { PlanLimitBanner, PlanUsageBadge } from "@/components/dash/PlanLimitBanner";
import { PageHeader, downloadFile, errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Button,
  EmptyState,
  Field,
  Input,
  LinkButton,
  Segmented,
  Select,
  Sheet,
  Skeleton,
  Stepper,
  useToast,
} from "@/components/ui";
import { IconDownload, IconEdit, IconExternal, IconPlus, IconTables } from "@/components/ui/icons";
import { staffToken } from "@/lib/api";
import { billingApi, isPlanLimitError, type BillingOverview } from "@/lib/billing";
import { API } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type Table = {
  id: string;
  label: string;
  token: string;
  status: string;
  seats: number;
  branchId: string;
};
type Branch = { id: string; name: string };

const PREFIX_PRESETS = [
  { label: "T1…", value: "T" },
  { label: "Table 1…", value: "Table " },
  { label: "Patio 1…", value: "Patio " },
  { label: "Booth 1…", value: "Booth " },
  { label: "VIP 1…", value: "VIP " },
];

export default function TablesPage() {
  const toast = useToast();
  const [tables, setTables] = useState<Table[] | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [limitErr, setLimitErr] = useState("");

  // Add sheet state (single named table or bulk numbered with custom prefix)
  const [adding, setAdding] = useState(false);
  const [addMode, setAddMode] = useState<"single" | "bulk">("single");
  const [form, setForm] = useState({
    label: "",
    prefix: "T",
    count: 6,
    branchId: "",
    seats: 4,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Edit / rename sheet state
  const [editing, setEditing] = useState<Table | null>(null);
  const [editForm, setEditForm] = useState({ label: "", branchId: "", seats: 4 });
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState("");

  function refreshBilling() {
    billingApi
      .get()
      .then(setBilling)
      .catch(() => {
        /* non-blocking */
      });
  }

  useEffect(() => {
    staffApi<Table[]>("/api/tables")
      .then(setTables)
      .catch((e) => {
        setTables([]);
        toast.error(errText(e));
      });
    staffApi<Branch[]>("/api/branches")
      .then((b) => {
        setBranches(b);
        setForm((f) => ({ ...f, branchId: f.branchId || b[0]?.id || "" }));
      })
      .catch(() => setBranches([]));
    refreshBilling();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openAdd() {
    setErr("");
    setAdding(true);
  }

  function openEdit(t: Table) {
    setEditing(t);
    setEditForm({
      label: t.label,
      branchId: t.branchId || branches[0]?.id || "",
      seats: t.seats || 4,
    });
    setEditErr("");
  }

  const activePrefix = form.prefix.trim() ? form.prefix.replace(/^\s+/, "") : "T";

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (addMode === "single") {
      const label = form.label.trim();
      if (!label) return setErr("Give the table a name guests will see, like T12 or Patio 3.");
      if (label.length > 40) return setErr("Keep the table name under 40 characters.");
      setBusy(true);
      try {
        await staffApi("/api/tables", {
          method: "POST",
          body: JSON.stringify({
            label,
            branchId: form.branchId,
            seats: form.seats,
          }),
        });
        setTables(await staffApi("/api/tables"));
        refreshBilling();
        setLimitErr("");
        toast.success(`${label} is ready. Print its card next.`);
        setForm((f) => ({ ...f, label: "" }));
        setAdding(false);
      } catch (e) {
        const msg = errText(e);
        setErr(msg);
        if (isPlanLimitError(e)) setLimitErr(msg);
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      const created = await staffApi<Table[]>("/api/tables/bulk", {
        method: "POST",
        body: JSON.stringify({
          branchId: form.branchId,
          count: form.count,
          seats: form.seats,
          prefix: activePrefix,
        }),
      });
      setTables(await staffApi("/api/tables"));
      refreshBilling();
      setLimitErr("");
      const n = created.length;
      toast.success(`Added ${n} ${n === 1 ? "table" : "tables"} with QR cards.`);
      setAdding(false);
    } catch (e) {
      const msg = errText(e);
      setErr(msg);
      if (isPlanLimitError(e)) setLimitErr(msg);
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const label = editForm.label.trim();
    if (!label) return setEditErr("Give the table a name guests will see.");
    if (label.length > 40) return setEditErr("Keep the table name under 40 characters.");
    setEditBusy(true);
    setEditErr("");
    try {
      const updated = await staffApi<Table>(`/api/tables/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          label,
          branchId: editForm.branchId,
          seats: editForm.seats,
        }),
      });
      setTables((prev) => (prev ? prev.map((t) => (t.id === updated.id ? updated : t)) : prev));
      toast.success(`Saved "${updated.label}".`);
      setEditing(null);
    } catch (e) {
      setEditErr(errText(e));
    } finally {
      setEditBusy(false);
    }
  }

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name;
  const { can } = useAccess();

  return (
    <>
      <PageHeader
        title="Tables"
        description="Each table has its own QR card. Print it and stand it where guests can scan."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {billing ? (
              <PlanUsageBadge
                used={billing.usage.tables}
                limit={billing.usage.maxTables}
                noun="tables"
              />
            ) : null}
            {can("tables.create") ? (
              <Button leading={<IconPlus size={18} />} onClick={openAdd}>
                Add table
              </Button>
            ) : null}
          </div>
        }
      />
      <PlanLimitBanner
        plan={billing?.plan}
        used={billing?.usage.tables}
        limit={billing?.usage.maxTables}
        resource="tables"
        errorMessage={limitErr}
      />
      {tables === null ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[380px] rounded-[28px]" />
          ))}
        </div>
      ) : tables.length === 0 ? (
        <EmptyState
          icon={<IconTables size={26} />}
          title="No tables yet"
          action={
            can("tables.create") ? (
              <Button onClick={openAdd}>Add your first table</Button>
            ) : undefined
          }
        >
          Add a table to get its QR card. Guests scan it to see the menu and order.
        </EmptyState>
      ) : (
        <div className="u-stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tables.map((t) => (
            <article key={t.id} className="dash-qr">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-heading text-2xl font-bold tracking-tight">
                    {t.label}
                  </p>
                  <p className="text-[13px] text-white/60">
                    {[branchName(t.branchId), t.seats ? `${t.seats} seats` : "", t.status]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {can("tables.update") ? (
                    <button
                      type="button"
                      onClick={() => openEdit(t)}
                      className="u-btn u-btn-sm u-btn-icon bg-white/10 text-white hover:bg-white/20"
                      aria-label={`Rename or edit ${t.label}`}
                      title="Rename or edit table"
                    >
                      <IconEdit size={16} />
                    </button>
                  ) : null}
                  <a
                    href={`/t/${t.token}`}
                    target="_blank"
                    rel="noreferrer"
                    className="u-btn u-btn-sm u-btn-icon bg-white/10 text-white hover:bg-white/20"
                    aria-label={`Open the menu for ${t.label}`}
                    title="Open guest menu"
                  >
                    <IconExternal size={18} />
                  </a>
                </div>
              </div>
              <div className="mx-auto mt-5 w-[168px] rounded-[24px] bg-white p-3">
                <Qr id={t.id} />
              </div>
              <p className="mt-5 text-center font-heading text-xl font-bold tracking-tight">
                Scan. Order. <span className="rounded-md bg-lime px-1.5 text-midnight">Nibbl.</span>
              </p>
              <p className="mt-1 text-center text-[13px] text-white/60">No app. No account.</p>
              <Button
                variant="lime"
                block
                className="mt-5"
                leading={<IconDownload size={18} />}
                onClick={() =>
                  downloadFile(`${API}/api/tables/${t.id}/card.pdf`, `${t.label}.pdf`).catch((e) =>
                    toast.error(errText(e))
                  )
                }
              >
                Print QR card
              </Button>
            </article>
          ))}
        </div>
      )}

      <Sheet
        open={adding}
        onClose={() => setAdding(false)}
        title={addMode === "bulk" ? "Add multiple tables" : "Add a table"}
        description="Each table gets its own QR card straight away."
      >
        <form id="add-table" onSubmit={add} className="grid gap-5">
          <Segmented
            label="Add mode"
            value={addMode}
            onChange={(v) => {
              setAddMode(v);
              setErr("");
            }}
            options={[
              { value: "single", label: "One table" },
              { value: "bulk", label: "Multiple tables" },
            ]}
          />

          {addMode === "single" ? (
            <Field
              label="Table name"
              hint="What guests and staff see, like T12, Patio 3, or VIP Lounge."
              error={err}
            >
              <Input
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                placeholder="Patio 3"
                maxLength={40}
                autoComplete="off"
                data-autofocus
              />
            </Field>
          ) : (
            <>
              <Field
                label="Naming prefix"
                hint={
                  form.count === 1
                    ? `Will add ${activePrefix}1 (skipping names already taken).`
                    : `Will add ${form.count} tables starting from ${activePrefix}1 (skipping names already taken).`
                }
                error={err}
              >
                <div className="grid gap-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {PREFIX_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setForm({ ...form, prefix: p.value })}
                        className={`h-8 rounded-full px-3 text-xs font-semibold transition ${
                          form.prefix === p.value
                            ? "bg-midnight text-white"
                            : "bg-[rgba(11,31,51,0.05)] text-midnight hover:bg-[rgba(11,31,51,0.09)]"
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <Input
                    value={form.prefix}
                    onChange={(e) => setForm({ ...form, prefix: e.target.value })}
                    placeholder="Patio "
                    maxLength={24}
                    autoComplete="off"
                  />
                </div>
              </Field>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="u-label">How many</p>
                  <p className="u-hint">Add up to 100 at once.</p>
                </div>
                <Stepper
                  label="How many tables"
                  value={form.count}
                  min={1}
                  max={100}
                  onChange={(count) => setForm({ ...form, count })}
                />
              </div>
            </>
          )}

          {branches.length > 1 ? (
            <Field label="Branch">
              <Select
                value={form.branchId}
                onChange={(v) => setForm({ ...form, branchId: v })}
                options={branches.map((b) => ({ value: b.id, label: b.name }))}
                sheetTitle="Branch"
              />
            </Field>
          ) : null}
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="u-label">Seats</p>
              <p className="u-hint">How many people each table seats.</p>
            </div>
            <Stepper
              label="Seats"
              value={form.seats}
              min={1}
              max={30}
              onChange={(seats) => setForm({ ...form, seats })}
            />
          </div>
          {limitErr && err ? (
            <div className="flex items-center justify-between gap-3 rounded-[16px] bg-[#f4f7ff] p-3.5 text-[13px]">
              <span className="text-midnight">Need more tables on your plan?</span>
              <LinkButton href="/dashboard/settings#billing" size="sm" variant="primary">
                Upgrade plan
              </LinkButton>
            </div>
          ) : null}
          <Button type="submit" size="lg" block loading={busy}>
            {addMode === "bulk"
              ? `Add ${form.count} ${form.count === 1 ? "table" : "tables"}`
              : "Add table"}
          </Button>
        </form>
      </Sheet>

      <Sheet
        open={!!editing}
        onClose={() => setEditing(null)}
        title="Rename table"
        description="Update the table name or seats anytime."
      >
        <form onSubmit={saveEdit} className="grid gap-5">
          <Field
            label="Table name"
            hint="What guests and staff see on menus, orders, and new QR cards."
            error={editErr}
          >
            <Input
              value={editForm.label}
              onChange={(e) => setEditForm({ ...editForm, label: e.target.value })}
              placeholder="Patio 3"
              maxLength={40}
              autoComplete="off"
              data-autofocus
            />
          </Field>
          {branches.length > 1 ? (
            <Field label="Branch">
              <Select
                value={editForm.branchId}
                onChange={(v) => setEditForm({ ...editForm, branchId: v })}
                options={branches.map((b) => ({ value: b.id, label: b.name }))}
                sheetTitle="Branch"
              />
            </Field>
          ) : null}
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="u-label">Seats</p>
              <p className="u-hint">How many people it seats.</p>
            </div>
            <Stepper
              label="Seats"
              value={editForm.seats}
              min={1}
              max={30}
              onChange={(seats) => setEditForm({ ...editForm, seats })}
            />
          </div>
          <Alert tone="info">
            Already-printed QR cards keep working after a rename. Print a fresh card if you want the
            new name on the stand.
          </Alert>
          <Button type="submit" size="lg" block loading={editBusy}>
            Save changes
          </Button>
        </form>
      </Sheet>
    </>
  );
}

function Qr({ id }: { id: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "";
    fetch(`${API}/api/tables/${id}/qr.png`, {
      headers: { Authorization: `Bearer ${staffToken()}` },
    })
      .then((r) => r.blob())
      .then((b) => {
        url = URL.createObjectURL(b);
        setSrc(url);
      })
      .catch(() => setSrc(""));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return src ? (
    <img alt="" src={src} width={144} height={144} className="block h-36 w-36" />
  ) : (
    <Skeleton className="h-36 w-36" />
  );
}
