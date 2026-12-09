"use client";

import { useEffect, useState } from "react";
import { PageHeader, downloadFile, errText, staffApi } from "@/components/dash/Shell";
import {
  Button,
  EmptyState,
  Field,
  Input,
  Select,
  Sheet,
  Skeleton,
  Stepper,
  useToast,
} from "@/components/ui";
import { IconDownload, IconExternal, IconPlus, IconTables } from "@/components/ui/icons";
import { staffToken } from "@/lib/api";
import { API } from "@/lib/format";

type Table = {
  id: string;
  label: string;
  token: string;
  status: string;
  seats: number;
  branchId: string;
};
type Branch = { id: string; name: string };

export default function TablesPage() {
  const toast = useToast();
  const [tables, setTables] = useState<Table[] | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ label: "", branchId: "", seats: 4 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!form.label.trim()) return setErr("Give the table a name guests will see, like T12.");
    setBusy(true);
    setErr("");
    try {
      await staffApi("/api/tables", {
        method: "POST",
        body: JSON.stringify({
          label: form.label.trim(),
          branchId: form.branchId,
          seats: form.seats,
        }),
      });
      setTables(await staffApi("/api/tables"));
      toast.success(`${form.label.trim()} is ready. Print its card next.`);
      setForm((f) => ({ ...f, label: "" }));
      setAdding(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name;

  return (
    <>
      <PageHeader
        title="Tables"
        description="Each table has its own QR card. Print it and stand it where guests can scan."
        actions={
          <Button leading={<IconPlus size={18} />} onClick={() => setAdding(true)}>
            Add table
          </Button>
        }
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
          action={<Button onClick={() => setAdding(true)}>Add your first table</Button>}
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
                <a
                  href={`/t/${t.token}`}
                  target="_blank"
                  rel="noreferrer"
                  className="u-btn u-btn-sm u-btn-icon shrink-0 bg-white/10 text-white hover:bg-white/20"
                  aria-label={`Open the menu for ${t.label}`}
                >
                  <IconExternal size={18} />
                </a>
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
        title="Add a table"
        description="It gets its own QR card straight away."
      >
        <form id="add-table" onSubmit={add} className="grid gap-5">
          <Field
            label="Table name"
            hint="What guests and staff see, like T12 or Patio 3."
            error={err}
          >
            <Input
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              placeholder="T12"
              maxLength={24}
              autoComplete="off"
              data-autofocus
            />
          </Field>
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
              <p className="u-hint">How many people it seats.</p>
            </div>
            <Stepper
              label="Seats"
              value={form.seats}
              min={1}
              max={30}
              onChange={(seats) => setForm({ ...form, seats })}
            />
          </div>
          <Button type="submit" size="lg" block loading={busy}>
            Add table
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
