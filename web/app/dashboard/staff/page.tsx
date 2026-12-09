"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  PasswordInput,
  RadioGroup,
  Sheet,
  SkeletonRows,
  useToast,
} from "@/components/ui";
import { IconPlus, IconStaff } from "@/components/ui/icons";

type Role = "owner" | "manager" | "waiter" | "kitchen";
type Staff = { id: string; name: string; email: string; role: Role; active: boolean };

const roles: { value: Role; label: string; description: string }[] = [
  { value: "waiter", label: "Waiter", description: "Orders, calls, tables and receipts" },
  { value: "kitchen", label: "Kitchen", description: "The order board only" },
  {
    value: "manager",
    label: "Manager",
    description: "Everything except branches, staff and settings",
  },
  { value: "owner", label: "Owner", description: "Full access, including staff and settings" },
];
const roleTone = { owner: "dark", manager: "blue", waiter: "neutral", kitchen: "amber" } as const;

const blank = { name: "", email: "", password: "", role: "waiter" as Role };

export default function StaffPage() {
  const toast = useToast();
  const [rows, setRows] = useState<Staff[] | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [errs, setErrs] = useState<{ name?: string; email?: string; password?: string }>({});
  const [busy, setBusy] = useState(false);

  async function load() {
    setRows(await staffApi<Staff[]>("/api/staff"));
  }
  useEffect(() => {
    load().catch((e) => {
      setRows([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errs = {};
    if (!form.name.trim()) next.name = "Enter their name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email.";
    if (form.password.length < 8) next.password = "Use at least 8 characters.";
    setErrs(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await staffApi("/api/staff", {
        method: "POST",
        body: JSON.stringify({ ...form, name: form.name.trim(), email: form.email.trim() }),
      });
      await load();
      toast.success(`${form.name.trim()} can sign in now.`);
      setOpen(false);
    } catch (e) {
      setErrs({ email: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Staff"
        description="Owner, manager, waiter and kitchen each see only what they need."
        actions={
          <Button
            leading={<IconPlus size={18} />}
            onClick={() => {
              setForm(blank);
              setErrs({});
              setOpen(true);
            }}
          >
            Add staff
          </Button>
        }
      />
      {rows === null ? (
        <SkeletonRows rows={4} height={72} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<IconStaff size={26} />} title="Just you so far" />
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {rows.map((s) => (
            <li key={s.id} className="dash-row">
              <span className="dash-avatar dash-avatar-sm" aria-hidden="true">
                {(s.name || "?").charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{s.name}</p>
                <p className="truncate text-[13px] text-slate">{s.email}</p>
              </div>
              {s.active === false ? <Badge>Inactive</Badge> : null}
              <Badge tone={roleTone[s.role] || "neutral"}>
                <span className="capitalize">{s.role}</span>
              </Badge>
            </li>
          ))}
        </ul>
      )}

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Add a team member"
        description="Share the password with them in person. They can change it with Forgot password."
      >
        <form onSubmit={add} className="grid gap-5" noValidate>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Name" error={errs.name}>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                autoComplete="off"
                maxLength={60}
                data-autofocus
              />
            </Field>
            <Field label="Email" error={errs.email}>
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
          <Field label="Temporary password" error={errs.password} hint="At least 8 characters.">
            <PasswordInput
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              maxLength={72}
            />
          </Field>
          <RadioGroup
            legend="Role"
            value={form.role}
            onChange={(role) => setForm({ ...form, role })}
            options={roles}
            columns={2}
          />
          <Button type="submit" size="lg" block loading={busy}>
            Add to team
          </Button>
        </form>
      </Sheet>
    </>
  );
}
