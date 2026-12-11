"use client";

import { useEffect, useState } from "react";
import { PlanLimitBanner, PlanUsageBadge } from "@/components/dash/PlanLimitBanner";
import { PageHeader, downloadFile, errText, staffApi } from "@/components/dash/Shell";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  LinkButton,
  Sheet,
  SkeletonRows,
  useToast,
} from "@/components/ui";
import { IconBranches, IconDownload, IconExternal, IconPlus } from "@/components/ui/icons";
import { billingApi, isPlanLimitError, type BillingOverview } from "@/lib/billing";
import { API } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type Branch = { id: string; name: string; address: string };
type Table = { id: string; label: string; token: string; branchId: string; status: string };

export default function BranchesPage() {
  const toast = useToast();
  const { can } = useAccess();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [tables, setTables] = useState<Table[]>([]);
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [limitErr, setLimitErr] = useState("");
  const [draft, setDraft] = useState<Record<string, Branch>>({});
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", address: "" });
  const [formErr, setFormErr] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    const [b, t] = await Promise.all([
      staffApi<Branch[]>("/api/branches"),
      staffApi<Table[]>("/api/tables"),
    ]);
    setBranches(b);
    setTables(t);
    setDraft(Object.fromEntries(b.map((row) => [row.id, { ...row }])));
    billingApi
      .get()
      .then(setBilling)
      .catch(() => {
        /* non-blocking */
      });
  }
  useEffect(() => {
    load().catch((e) => {
      setBranches([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(e: React.FormEvent, id: string) {
    e.preventDefault();
    setBusy(id);
    try {
      await staffApi(`/api/branches/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: draft[id].name, address: draft[id].address }),
      });
      await load();
      toast.success(`${draft[id].name} saved.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return setFormErr("Name the branch, like East Legon.");
    setBusy("add");
    setFormErr("");
    try {
      await staffApi("/api/branches", { method: "POST", body: JSON.stringify(form) });
      await load();
      setLimitErr("");
      toast.success(`${form.name.trim()} added.`);
      setForm({ name: "", address: "" });
      setAdding(false);
    } catch (e) {
      const msg = errText(e);
      setFormErr(msg);
      if (isPlanLimitError(e)) setLimitErr(msg);
    } finally {
      setBusy("");
    }
  }

  const changed = (b: Branch) =>
    draft[b.id] && (draft[b.id].name !== b.name || draft[b.id].address !== b.address);

  return (
    <>
      <PageHeader
        title="Branches"
        description="Each branch has its own tables. Starter includes 1 branch, Growth includes 3, and Pro includes 15 (+GH₵ 99/mo per extra branch)."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {billing ? (
              <PlanUsageBadge
                used={billing.usage.branches}
                limit={billing.usage.allowedBranches}
                noun="branches"
              />
            ) : null}
            {can("branches.create") ? (
              <Button leading={<IconPlus size={18} />} onClick={() => setAdding(true)}>
                Add branch
              </Button>
            ) : null}
          </div>
        }
      />
      <PlanLimitBanner
        plan={billing?.plan}
        used={billing?.usage.branches}
        limit={billing?.usage.allowedBranches}
        resource="branches"
        errorMessage={limitErr}
      />
      {branches === null ? (
        <SkeletonRows rows={2} height={220} />
      ) : branches.length === 0 ? (
        <EmptyState
          icon={<IconBranches size={26} />}
          title="No branches yet"
          action={
            can("branches.create") ? (
              <Button onClick={() => setAdding(true)}>Add the first branch</Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4">
          {branches.map((b) => {
            const list = tables.filter((t) => t.branchId === b.id);
            return (
              <article key={b.id} className="u-surface u-surface-pad">
                <form
                  onSubmit={(e) => save(e, b.id)}
                  className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] md:items-end"
                >
                  <Field label="Name">
                    <Input
                      value={draft[b.id]?.name || ""}
                      onChange={(e) =>
                        setDraft({ ...draft, [b.id]: { ...draft[b.id], name: e.target.value } })
                      }
                      maxLength={60}
                      readOnly={!can("branches.update")}
                    />
                  </Field>
                  <Field label="Address">
                    <Input
                      value={draft[b.id]?.address || ""}
                      onChange={(e) =>
                        setDraft({ ...draft, [b.id]: { ...draft[b.id], address: e.target.value } })
                      }
                      maxLength={140}
                      readOnly={!can("branches.update")}
                    />
                  </Field>
                  {can("branches.update") ? (
                    <Button
                      type="submit"
                      variant={changed(b) ? "primary" : "soft"}
                      disabled={!changed(b)}
                      loading={busy === b.id}
                    >
                      Save
                    </Button>
                  ) : null}
                </form>
                <div className="mt-6 flex items-center justify-between">
                  <h3 className="text-[15px] font-semibold">Tables</h3>
                  <Badge>{list.length}</Badge>
                </div>
                {list.length ? (
                  <ul className="dash-list mt-2">
                    {list.map((t) => (
                      <li key={t.id} className="flex items-center gap-3 py-3">
                        <div className="min-w-0 flex-1">
                          <span className="font-heading font-bold">{t.label}</span>{" "}
                          <span className="text-[13px] capitalize text-slate">{t.status}</span>
                        </div>
                        <a
                          className="u-btn u-btn-soft u-btn-sm u-btn-icon"
                          href={`/t/${t.token}`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open the menu for ${t.label}`}
                        >
                          <IconExternal size={17} />
                        </a>
                        <Button
                          size="sm"
                          variant="soft"
                          leading={<IconDownload size={17} />}
                          onClick={() =>
                            downloadFile(
                              `${API}/api/tables/${t.id}/card.pdf`,
                              `${t.label}.pdf`
                            ).catch((e) => toast.error(errText(e)))
                          }
                        >
                          QR card
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-[15px] text-slate">
                    No tables here yet. Add them under Tables.
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a branch">
        <form onSubmit={add} className="grid gap-5" noValidate>
          <Field label="Branch name" error={formErr}>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="East Legon"
              maxLength={60}
              data-autofocus
            />
          </Field>
          <Field label="Address" optional>
            <Input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="12 Lagos Avenue"
              maxLength={140}
              autoComplete="street-address"
            />
          </Field>
          {limitErr && formErr ? (
            <LinkButton href="/dashboard/settings#billing" size="sm" variant="primary">
              Add extra branch or upgrade plan
            </LinkButton>
          ) : null}
          <Button type="submit" size="lg" block loading={busy === "add"}>
            Add branch
          </Button>
        </form>
      </Sheet>
    </>
  );
}
