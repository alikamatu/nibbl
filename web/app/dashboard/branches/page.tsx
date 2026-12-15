"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BranchEditorSheet, type BranchRecord } from "@/components/branches/BranchEditorSheet";
import { PlanLimitBanner, PlanUsageBadge } from "@/components/dash/PlanLimitBanner";
import { PageHeader, downloadFile, errText, staffApi, useStaff } from "@/components/dash/Shell";
import { Badge, Button, EmptyState, LinkButton, SkeletonRows, useToast } from "@/components/ui";
import {
  IconBranches,
  IconClock,
  IconDownload,
  IconEdit,
  IconExternal,
  IconOrders,
  IconPlus,
  IconStaff,
  IconTables,
} from "@/components/ui/icons";
import { billingApi, type BillingOverview } from "@/lib/billing";
import { API } from "@/lib/format";
import { openStatusNow, whatsappLink } from "@/lib/profile";
import { useAccess } from "@/lib/rbac";

type TableRow = {
  id: string;
  label: string;
  token: string;
  branchId: string;
  seats?: number;
  status: string;
};

type StaffRow = {
  id: string;
  name: string;
  role: string;
  branchId?: string;
  active: boolean;
};

export default function BranchesPage() {
  const toast = useToast();
  const profile = useStaff();
  const { can } = useAccess();
  const canCreate = can("branches.create");
  const canUpdate = can("branches.update");
  const canStaff = can("staff.view");

  const [branches, setBranches] = useState<BranchRecord[] | null>(null);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [staffList, setStaffList] = useState<StaffRow[]>([]);
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [limitErr, setLimitErr] = useState("");
  const [editor, setEditor] = useState<{ open: boolean; branch: BranchRecord | null }>({
    open: false,
    branch: null,
  });
  const [busyId, setBusyId] = useState("");
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    const [b, t, st] = await Promise.all([
      staffApi<BranchRecord[]>("/api/branches"),
      staffApi<TableRow[]>("/api/tables").catch(() => []),
      canStaff ? staffApi<StaffRow[]>("/api/staff").catch(() => []) : Promise.resolve([]),
    ]);
    setBranches(b);
    setTables(t);
    setStaffList(st);
    billingApi
      .get()
      .then(setBilling)
      .catch(() => {});
  }, [canStaff]);

  useEffect(() => {
    load().catch((e) => {
      setBranches([]);
      toast.error(errText(e));
    });
  }, [load, toast]);

  async function togglePause(b: BranchRecord) {
    setBusyId(b.id);
    try {
      await staffApi(`/api/branches/${b.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: b.name,
          address: b.address,
          city: b.city || "",
          landmark: b.landmark || "",
          phone: b.phone || "",
          whatsapp: b.whatsapp || "",
          email: b.email || "",
          managerName: b.managerName || "",
          mapsUrl: b.mapsUrl || "",
          googleReviewUrl: b.googleReviewUrl || "",
          hours: b.hours || [],
          isPrimary: Boolean(b.isPrimary),
          paused: !b.paused,
        }),
      });
      await load();
      toast.success(
        b.paused ? `${b.name} is now accepting table orders.` : `${b.name} has been paused.`
      );
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyId("");
    }
  }

  const stats = useMemo(() => {
    const list = branches || [];
    const active = list.filter((b) => !b.paused).length;
    const paused = list.filter((b) => b.paused).length;
    const withPhone = list.filter((b) => Boolean(b.phone)).length;
    const assignedStaff = staffList.filter((s) => s.active && Boolean(s.branchId)).length;
    return {
      total: list.length,
      active,
      paused,
      withPhone,
      totalTables: tables.length,
      assignedStaff,
    };
  }, [branches, tables, staffList]);

  const restHours = profile?.restaurant?.hours;
  const restTz = profile?.restaurant?.timezone;

  return (
    <>
      <PageHeader
        title="Branches"
        description="Manage every location's phone number, WhatsApp, manager, address, Google links, opening hours, tables, and assigned staff."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {billing ? (
              <PlanUsageBadge
                used={billing.usage.branches}
                limit={billing.usage.allowedBranches}
                noun="branches"
              />
            ) : null}
            {canCreate ? (
              <Button
                leading={<IconPlus size={18} />}
                onClick={() => setEditor({ open: true, branch: null })}
              >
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

      {/* Nibbl Midnight Multi-Branch Summary Hero */}
      {branches && branches.length > 0 ? (
        <section className="relative mb-6 overflow-hidden rounded-[24px] bg-midnight p-5 text-white shadow-[0_14px_34px_rgba(11,31,51,0.16)] sm:p-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-[radial-gradient(circle,rgba(46,91,255,0.42),transparent_68%)]"
          />
          <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-lime">
                Location network
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px] text-white/80">
                <span>
                  <strong className="font-mono text-[18px] text-white">{stats.active}</strong>{" "}
                  active {stats.active === 1 ? "branch" : "branches"}
                </span>
                {stats.paused > 0 ? (
                  <span className="text-[#fbbf24]">
                    <strong className="font-mono text-[18px]">{stats.paused}</strong> paused
                  </span>
                ) : null}
                <span>
                  <strong className="font-mono text-[18px] text-white">{stats.totalTables}</strong>{" "}
                  tables
                </span>
                {canStaff ? (
                  <span>
                    <strong className="font-mono text-[18px] text-white">
                      {stats.assignedStaff}
                    </strong>{" "}
                    branch-assigned staff
                  </span>
                ) : null}
                <span className="text-white/65">
                  {stats.withPhone}/{stats.total} with direct phone
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <LinkButton
                href="/dashboard/floor"
                size="sm"
                variant="white"
                leading={<IconOrders size={15} />}
              >
                Floor &amp; POS
              </LinkButton>
              <LinkButton
                href="/dashboard/tables"
                size="sm"
                variant="white"
                leading={<IconTables size={15} />}
              >
                Manage tables
              </LinkButton>
            </div>
          </div>
        </section>
      ) : null}

      {branches === null ? (
        <SkeletonRows rows={2} height={240} />
      ) : branches.length === 0 ? (
        <EmptyState
          icon={<IconBranches size={26} />}
          title="No branches yet"
          action={
            canCreate ? (
              <Button onClick={() => setEditor({ open: true, branch: null })}>
                Add the first branch
              </Button>
            ) : undefined
          }
        >
          Add your first location with its phone number, address, and opening hours.
        </EmptyState>
      ) : (
        <div className="grid gap-5">
          {branches.map((b) => {
            const branchTables = tables.filter((t) => t.branchId === b.id);
            const branchStaff = staffList.filter((s) => s.active && s.branchId === b.id);
            const hasCustomHours = Boolean(b.hours && b.hours.length === 7);
            const effectiveHours = hasCustomHours ? b.hours! : restHours || [];
            const openNow =
              effectiveHours.length === 7
                ? openStatusNow(effectiveHours, b.timezone || restTz)
                : null;
            const waHref = whatsappLink(b.whatsapp);
            const showAllTables = Boolean(expandedTables[b.id]);
            const previewTables = showAllTables ? branchTables : branchTables.slice(0, 6);

            const fullAddress = [b.address, b.city, b.landmark]
              .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
              .join(" · ");

            return (
              <article
                key={b.id}
                className="u-surface overflow-hidden rounded-[26px] border border-[rgba(11,31,51,0.06)]"
              >
                {/* Card Header */}
                <div className="flex flex-col gap-3 border-b border-[rgba(11,31,51,0.07)] p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-heading text-[22px] font-bold leading-tight tracking-tight text-midnight">
                        {b.name}
                      </h2>
                      {b.isPrimary ? <Badge tone="blue">Primary</Badge> : null}
                      <Badge tone={b.paused ? "amber" : "green"} dot>
                        {b.paused ? "Paused" : "Active"}
                      </Badge>
                      {openNow ? (
                        <Badge tone={openNow.isOpen ? "lime" : "neutral"}>{openNow.label}</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-[14px] text-slate">
                      {fullAddress || "No address added yet — click Edit details to add one."}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canUpdate ? (
                      <>
                        <Button
                          size="sm"
                          variant="white"
                          leading={<IconEdit size={14} />}
                          onClick={() => setEditor({ open: true, branch: b })}
                        >
                          Edit details
                        </Button>
                        <Button
                          size="sm"
                          variant={b.paused ? "lime" : "soft"}
                          loading={busyId === b.id}
                          onClick={() => togglePause(b)}
                        >
                          {b.paused ? "Reopen" : "Pause"}
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Contact, Links & Hours Grid */}
                <div className="grid gap-4 border-b border-[rgba(11,31,51,0.07)] bg-[#f6f8fb]/70 p-5 sm:grid-cols-3 sm:p-6">
                  <div className="grid gap-1.5 text-[13.5px]">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate">
                      Contact &amp; Manager
                    </p>
                    {b.phone ? (
                      <a
                        href={`tel:${b.phone.replace(/\s+/g, "")}`}
                        className="font-semibold text-midnight hover:text-scan"
                      >
                        Phone: {b.phone}
                      </a>
                    ) : (
                      <p className="text-slate">Phone: Inherits main venue</p>
                    )}
                    {b.whatsapp ? (
                      <a
                        href={waHref || "#"}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[#148a4b] hover:underline"
                      >
                        WhatsApp: {b.whatsapp}
                        <IconExternal size={12} />
                      </a>
                    ) : null}
                    {b.email ? (
                      <a href={`mailto:${b.email}`} className="truncate text-slate hover:text-scan">
                        {b.email}
                      </a>
                    ) : null}
                    {b.managerName ? (
                      <p className="text-slate">
                        Manager: <strong className="text-midnight">{b.managerName}</strong>
                      </p>
                    ) : null}
                  </div>

                  <div className="grid content-start gap-1.5 text-[13.5px]">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate">
                      Guest Links &amp; Hours
                    </p>
                    <p className="inline-flex items-center gap-1.5 text-midnight">
                      <IconClock size={14} className="text-slate" />
                      {hasCustomHours ? "Custom branch hours" : "Inherits main venue hours"}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {b.mapsUrl ? (
                        <a
                          href={b.mapsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-midnight shadow-sm hover:text-scan"
                        >
                          Google Maps <IconExternal size={11} />
                        </a>
                      ) : null}
                      {b.googleReviewUrl ? (
                        <a
                          href={b.googleReviewUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-midnight shadow-sm hover:text-scan"
                        >
                          Review link <IconExternal size={11} />
                        </a>
                      ) : null}
                      {!b.mapsUrl && !b.googleReviewUrl ? (
                        <span className="text-[12.5px] text-slate">
                          Inherits main venue Maps &amp; review links
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid content-start gap-2 text-[13.5px]">
                    <div className="flex items-center justify-between">
                      <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate">
                        Assigned Staff
                      </p>
                      <Badge tone="neutral">{branchStaff.length}</Badge>
                    </div>
                    {branchStaff.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {branchStaff.slice(0, 5).map((st) => (
                          <span
                            key={st.id}
                            className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-midnight shadow-sm"
                          >
                            <span>{st.name}</span>
                            <span className="font-mono text-[10px] uppercase text-slate">
                              {st.role}
                            </span>
                          </span>
                        ))}
                        {branchStaff.length > 5 ? (
                          <span className="rounded-full bg-midnight/8 px-2.5 py-1 text-[12px] font-semibold text-slate">
                            +{branchStaff.length - 5} more
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <p className="text-[12.5px] text-slate">
                        No branch-locked staff yet (owners &amp; all-branch staff have access).
                      </p>
                    )}
                    {canStaff ? (
                      <LinkButton
                        href="/dashboard/staff"
                        size="sm"
                        variant="ghost"
                        leading={<IconStaff size={14} />}
                        className="justify-self-start !px-2"
                      >
                        Assign staff
                      </LinkButton>
                    ) : null}
                  </div>
                </div>

                {/* Tables & QR Cards */}
                <div className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="font-heading text-[15px] font-bold text-midnight">Tables</h3>
                      <Badge>{branchTables.length}</Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      {branchTables.length > 6 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setExpandedTables((prev) => ({ ...prev, [b.id]: !prev[b.id] }))
                          }
                        >
                          {showAllTables ? "Show fewer" : `Show all ${branchTables.length}`}
                        </Button>
                      ) : null}
                      <LinkButton href="/dashboard/tables" size="sm" variant="soft">
                        Manage tables
                      </LinkButton>
                    </div>
                  </div>

                  {branchTables.length > 0 ? (
                    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {previewTables.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 rounded-[16px] bg-[#f6f8fb] px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-heading text-[14.5px] font-bold text-midnight">
                              {t.label}
                            </p>
                            <p className="text-[12px] capitalize text-slate">
                              {t.seats || 4} seats · {t.status}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <a
                              className="u-btn u-btn-white u-btn-sm u-btn-icon"
                              href={`/t/${t.token}`}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open menu for ${t.label}`}
                              title="Open guest QR menu"
                            >
                              <IconExternal size={15} />
                            </a>
                            <Button
                              size="sm"
                              variant="white"
                              icon
                              aria-label={`Download QR card for ${t.label}`}
                              title="Download QR card PDF"
                              onClick={() =>
                                downloadFile(
                                  `${API}/api/tables/${t.id}/card.pdf`,
                                  `${b.name}-${t.label}.pdf`
                                ).catch((e) => toast.error(errText(e)))
                              }
                            >
                              <IconDownload size={15} />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2.5 text-[14px] text-slate">
                      No tables in {b.name} yet. Add tables under{" "}
                      <a href="/dashboard/tables" className="font-semibold text-scan underline">
                        Tables
                      </a>
                      .
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <BranchEditorSheet
        open={editor.open}
        branch={editor.branch}
        totalBranches={branches?.length || 0}
        onClose={() => setEditor({ open: false, branch: null })}
        onSaved={async () => {
          setLimitErr("");
          await load();
        }}
        onLimitError={setLimitErr}
      />
    </>
  );
}
