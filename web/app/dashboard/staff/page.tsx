"use client";

import { useEffect, useMemo, useState } from "react";
import { PlanLimitBanner, PlanUsageBadge } from "@/components/dash/PlanLimitBanner";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  LinkButton,
  Select,
  Sheet,
  SkeletonRows,
  Switch,
  useConfirm,
  useToast,
} from "@/components/ui";
import { IconExternal, IconPlus, IconSend, IconStaff, IconX } from "@/components/ui/icons";
import { billingApi, isPlanLimitError, type BillingOverview } from "@/lib/billing";
import { useAccess, type Role } from "@/lib/rbac";
import { readSession } from "@/lib/session";

type Staff = {
  id: string;
  name: string;
  email: string;
  role: string;
  roleId?: string;
  branchId?: string;
  active: boolean;
  invitePending?: boolean;
  invitedAt?: string;
  joinedAt?: string;
};
type StaffSaved = Staff & { devLink?: string };
type ResetLinkResult = { devLink?: string };
type Branch = { id: string; name: string };

/** One value per role for pickers: a built-in key, or "custom:<id>". */
const roleKey = (r: Role) => (r.system ? r.key : `custom:${r.id}`);
const staffRoleKey = (s: Staff) => (s.role === "custom" ? `custom:${s.roleId}` : s.role);

const toBody = (value: string) =>
  value.startsWith("custom:")
    ? { role: "custom", roleId: value.slice(7) }
    : { role: value, roleId: "" };

const tone = (key: string) =>
  key === "owner" ? "dark" : key === "manager" ? "blue" : key === "kitchen" ? "amber" : "neutral";

type Form = {
  id?: string;
  name: string;
  email: string;
  role: string;
  branchId: string;
  active: boolean;
  invitePending?: boolean;
};
const blank: Form = {
  name: "",
  email: "",
  role: "waiter",
  branchId: "",
  active: true,
};

type DevNotice = {
  label: string;
  email: string;
  url: string;
};

export default function StaffPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAccess();
  const me = useMemo(() => readSession()?.staff.id, []);
  const [rows, setRows] = useState<Staff[] | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [limitErr, setLimitErr] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [errs, setErrs] = useState<{
    name?: string;
    email?: string;
    form?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState<"" | "resend" | "cancel" | "reset">("");
  const [devNotice, setDevNotice] = useState<DevNotice | null>(null);

  async function load() {
    const [s, r, b] = await Promise.all([
      staffApi<Staff[]>("/api/staff"),
      staffApi<Role[]>("/api/roles"),
      staffApi<Branch[]>("/api/branches"),
    ]);
    setRows(s);
    setRoles(r);
    setBranches(b);
    billingApi
      .get()
      .then(setBilling)
      .catch(() => {
        /* non-blocking */
      });
  }
  useEffect(() => {
    load().catch((e) => {
      setRows([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const roleByValue = useMemo(() => new Map(roles.map((r) => [roleKey(r), r])), [roles]);
  const isSelf = !!form?.id && form.id === me;
  const current = form ? roleByValue.get(form.role) : undefined;
  // Pick from roles you may give; keep the current one visible even if you couldn't give it.
  const roleOptions = roles
    .filter((r) => r.assignable || roleKey(r) === form?.role)
    .map((r) => ({
      value: roleKey(r),
      label: r.system ? r.name : `${r.name} (custom)`,
      description: r.description || `${r.permissions.length} permissions`,
      disabled: !r.assignable,
    }));

  function openAdd() {
    const fallback = roles.find((r) => r.assignable && r.key !== "owner");
    setErrs({});
    setForm({ ...blank, role: fallback ? roleKey(fallback) : "waiter" });
  }

  function openEdit(s: Staff) {
    setErrs({});
    setForm({
      id: s.id,
      name: s.name,
      email: s.email,
      role: staffRoleKey(s),
      branchId: s.branchId || "",
      active: s.active !== false,
      invitePending: !!s.invitePending,
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const next: typeof errs = {};
    if (!form.name.trim()) next.name = "Enter their name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email.";
    setErrs(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const body = JSON.stringify({
        name: form.name.trim(),
        email: form.email.trim(),
        branchId: form.role === "owner" ? "" : form.branchId,
        active: form.active,
        ...toBody(form.role),
      });
      if (form.id) {
        const res = await staffApi<StaffSaved>(`/api/staff/${form.id}`, { method: "PATCH", body });
        if (res.devLink) {
          setDevNotice({
            label: "Invitation link",
            email: res.email,
            url: res.devLink,
          });
          toast.success(`${res.name} updated and a fresh invite link was created.`);
        } else {
          toast.success(`${form.name.trim()} saved.`);
        }
      } else {
        const res = await staffApi<StaffSaved>("/api/staff", { method: "POST", body });
        if (res.devLink) {
          setDevNotice({
            label: "Invitation link",
            email: res.email,
            url: res.devLink,
          });
        }
        toast.success(`Invitation sent to ${res.email}.`);
      }
      await load();
      setLimitErr("");
      setForm(null);
    } catch (e) {
      const msg = errText(e);
      if (isPlanLimitError(e)) {
        setLimitErr(msg);
        setErrs({ form: msg });
      } else if (/email/i.test(msg)) setErrs({ email: msg });
      else setErrs({ form: msg });
    } finally {
      setBusy(false);
    }
  }

  async function resendInvite() {
    if (!form?.id) return;
    setActionBusy("resend");
    setErrs({});
    try {
      const res = await staffApi<StaffSaved>(`/api/staff/${form.id}/resend-invite`, {
        method: "POST",
        body: "{}",
      });
      if (res.devLink) {
        setDevNotice({
          label: "Fresh invitation link",
          email: res.email,
          url: res.devLink,
        });
      }
      toast.success(`Fresh invitation sent to ${res.email}. Older links stopped working.`);
      setForm(null);
    } catch (e) {
      setErrs({ form: errText(e) });
    } finally {
      setActionBusy("");
    }
  }

  async function cancelInvite() {
    if (!form?.id) return;
    const ok = await confirm({
      title: `Cancel ${form.name}'s invitation?`,
      body: "Their invite link will stop working right away and they'll be removed from the team list.",
      confirm: "Cancel invite",
      tone: "danger",
    });
    if (!ok) return;
    setActionBusy("cancel");
    setErrs({});
    try {
      await staffApi(`/api/staff/${form.id}/invite`, { method: "DELETE" });
      toast.success(`Invitation for ${form.name} cancelled.`);
      await load();
      setForm(null);
    } catch (e) {
      setErrs({ form: errText(e) });
    } finally {
      setActionBusy("");
    }
  }

  async function sendResetLink() {
    if (!form?.id) return;
    setActionBusy("reset");
    setErrs({});
    try {
      const res = await staffApi<ResetLinkResult>(`/api/staff/${form.id}/reset-password`, {
        method: "POST",
        body: "{}",
      });
      if (res.devLink) {
        setDevNotice({
          label: "Password reset link",
          email: form.email,
          url: res.devLink,
        });
      }
      toast.success(`Password reset link sent to ${form.email}.`);
      setForm(null);
    } catch (e) {
      setErrs({ form: errText(e) });
    } finally {
      setActionBusy("");
    }
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied to clipboard.");
    } catch {
      toast.info("Copy the link from the box.");
    }
  }

  const branchName = (id?: string) => branches.find((b) => b.id === id)?.name;

  return (
    <>
      <PageHeader
        title="Staff"
        description="Invite teammates by email — they pick their own password and get the access set by their role."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {billing ? (
              <PlanUsageBadge
                used={billing.usage.staff}
                limit={billing.usage.maxStaff}
                noun="active staff"
              />
            ) : null}
            {can("staff.create") ? (
              <Button leading={<IconPlus size={18} />} onClick={openAdd} disabled={!roles.length}>
                Invite staff
              </Button>
            ) : null}
          </div>
        }
      />
      <PlanLimitBanner
        plan={billing?.plan}
        used={billing?.usage.staff}
        limit={billing?.usage.maxStaff}
        resource="staff"
        errorMessage={limitErr}
      />

      {devNotice ? (
        <div className="mb-5 rounded-[22px] bg-midnight p-5 text-white shadow-[var(--ui-shadow-2)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-lime">
                Development only · {devNotice.label}
              </p>
              <p className="mt-1 text-[14px] text-white/80">
                Email isn&apos;t connected locally, so here is the link for{" "}
                <strong className="font-semibold text-white">{devNotice.email}</strong>:
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDevNotice(null)}
              aria-label="Dismiss link"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-white/80 hover:bg-white/20"
            >
              <IconX size={15} />
            </button>
          </div>
          <p className="mt-3 break-all rounded-[12px] bg-white/10 px-3 py-2 font-mono text-[12px] text-white/90">
            {devNotice.url}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="lime" onClick={() => copyLink(devNotice.url)}>
              Copy link
            </Button>
            <a
              href={devNotice.url.replace(/^https?:\/\/[^/]+/, "")}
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

      {rows === null ? (
        <SkeletonRows rows={4} height={72} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<IconStaff size={26} />}
          title="Just you so far"
          action={
            can("staff.create") ? (
              <Button leading={<IconSend size={16} />} onClick={openAdd} disabled={!roles.length}>
                Invite your first teammate
              </Button>
            ) : undefined
          }
        >
          Send an invitation link by email — they choose their own password and join straight away.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {rows.map((s) => {
            const r = roleByValue.get(staffRoleKey(s));
            const body = (
              <>
                <span className="dash-avatar dash-avatar-sm" aria-hidden="true">
                  {(s.name || "?").charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    {s.name}
                    {s.id === me ? <span className="font-normal text-slate"> (you)</span> : null}
                  </p>
                  <p className="truncate text-[13px] text-slate">
                    {[s.email, branchName(s.branchId)].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {s.invitePending ? <Badge tone="amber">Invite pending</Badge> : null}
                {s.active === false ? <Badge>Inactive</Badge> : null}
                <Badge tone={tone(s.role)}>
                  {r?.name || (s.role === "custom" ? "Removed role" : s.role)}
                </Badge>
              </>
            );
            return (
              <li key={s.id}>
                {can("staff.update") ? (
                  <button
                    type="button"
                    className="dash-row w-full text-left"
                    onClick={() => openEdit(s)}
                    aria-label={`Edit ${s.name}`}
                  >
                    {body}
                  </button>
                ) : (
                  <div className="dash-row">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Sheet
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? `Edit ${form.name || "team member"}` : "Invite a team member"}
        description={
          form?.id
            ? form.invitePending
              ? "They haven't accepted their invite yet. You can resend or cancel it below."
              : "Role changes apply the next time they do anything. Team members always choose their own passwords."
            : "We'll email them an invitation link (valid for 7 days) so they can choose their own password."
        }
      >
        {form ? (
          <form onSubmit={save} className="grid gap-5" noValidate>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Name" error={errs.name}>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  autoComplete="off"
                  maxLength={80}
                  data-autofocus
                />
              </Field>
              <Field
                label="Email"
                error={errs.email}
                hint={
                  form.id && form.invitePending
                    ? "Changing this sends a fresh invite link to the new email."
                    : undefined
                }
              >
                <Input
                  type="email"
                  inputMode="email"
                  autoCapitalize="none"
                  autoComplete="off"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </Field>
            </div>
            <Field
              label="Role"
              hint={
                isSelf
                  ? "You can't change your own role. Ask another owner."
                  : current
                    ? `${current.permissions.length} permissions. See Roles for the details.`
                    : undefined
              }
            >
              <Select
                value={form.role}
                onChange={(role) => setForm({ ...form, role })}
                options={roleOptions}
                sheetTitle="Role"
                disabled={isSelf}
              />
            </Field>
            {form.role !== "owner" && branches.length > 1 ? (
              <Field label="Branch" hint="Someone tied to a branch only sees that branch.">
                <Select
                  value={form.branchId}
                  onChange={(branchId) => setForm({ ...form, branchId })}
                  options={[
                    { value: "", label: "All branches" },
                    ...branches.map((b) => ({ value: b.id, label: b.name })),
                  ]}
                  sheetTitle="Branch"
                  disabled={isSelf}
                />
              </Field>
            ) : null}
            {form.id && !isSelf && !form.invitePending ? (
              <Switch
                label="Active"
                description="Switching this off signs them out at once and stops them signing in."
                checked={form.active}
                onChange={(active) => setForm({ ...form, active })}
              />
            ) : null}
            {!form.id ? (
              <Alert tone="info">
                Your restaurant&apos;s logo and brand colors are automatically included in the
                invitation email.
              </Alert>
            ) : null}
            {errs.form ? (
              <div className="grid gap-2.5">
                <Alert tone="error">{errs.form}</Alert>
                {limitErr ? (
                  <LinkButton href="/dashboard/settings#billing" size="sm" variant="primary">
                    Upgrade plan in Billing
                  </LinkButton>
                ) : null}
              </div>
            ) : null}
            <Button
              type="submit"
              size="lg"
              block
              loading={busy}
              leading={!form.id ? <IconSend size={17} /> : undefined}
            >
              {form.id ? "Save changes" : "Send invite"}
            </Button>

            {form.id && form.invitePending ? (
              <div className="grid gap-2.5 border-t border-[rgba(11,31,51,0.08)] pt-4">
                <p className="u-label">Invitation</p>
                <div className="flex flex-wrap gap-2">
                  {can("staff.create") ? (
                    <Button
                      type="button"
                      variant="soft"
                      className="flex-1"
                      leading={<IconSend size={15} />}
                      loading={actionBusy === "resend"}
                      onClick={resendInvite}
                    >
                      Resend invite
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="danger"
                    className="flex-1"
                    loading={actionBusy === "cancel"}
                    onClick={cancelInvite}
                  >
                    Cancel invite
                  </Button>
                </div>
              </div>
            ) : null}

            {form.id && !form.invitePending && !isSelf && form.active ? (
              <div className="grid gap-2 border-t border-[rgba(11,31,51,0.08)] pt-4">
                <p className="u-label">Password help</p>
                <p className="u-hint">
                  Locked out? Email them a one-hour link so they can set a new password themselves.
                </p>
                <Button
                  type="button"
                  variant="soft"
                  leading={<IconSend size={15} />}
                  loading={actionBusy === "reset"}
                  onClick={sendResetLink}
                >
                  Send password reset link
                </Button>
              </div>
            ) : null}
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
