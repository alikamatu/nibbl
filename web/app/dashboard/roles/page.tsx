"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import { PermissionMatrix } from "@/components/dash/PermissionMatrix";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Sheet,
  SkeletonRows,
  Textarea,
  useConfirm,
  useToast,
} from "@/components/ui";
import { IconChevronRight, IconKey, IconPlus } from "@/components/ui/icons";
import { useAccess, type PermModule, type Role } from "@/lib/rbac";

type AuditEntry = {
  id: string;
  actorName: string;
  action: string;
  targetName: string;
  at: string;
  device?: string;
};

/** The editor: a new role, a custom role to change, or a built-in role to look at. */
type Draft = {
  id?: string;
  system: boolean;
  name: string;
  description: string;
  permissions: string[];
  members: number;
  baseName?: string;
};

const actionText: Record<string, string> = {
  "role.created": "created the role",
  "role.updated": "changed the role",
  "role.deleted": "deleted the role",
  "staff.created": "added",
  "staff.updated": "changed the account of",
};

export default function RolesPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { can, permissions } = useAccess();
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [modules, setModules] = useState<PermModule[]>([]);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formErr, setFormErr] = useState("");
  const [busy, setBusy] = useState("");

  const total = useMemo(() => modules.reduce((n, m) => n + m.actions.length, 0), [modules]);

  const load = useCallback(async () => {
    const [r, c] = await Promise.all([
      staffApi<Role[]>("/api/roles"),
      staffApi<{ modules: PermModule[] }>("/api/permissions"),
    ]);
    setRoles(r);
    setModules(c.modules);
  }, []);

  useEffect(() => {
    load().catch((e) => {
      setErr(errText(e));
      setRoles([]);
    });
  }, [load]);

  useEffect(() => {
    if (!can("audit.view")) return;
    staffApi<AuditEntry[]>("/api/audit?limit=20")
      .then(setAudit)
      .catch(() => setAudit([]));
    // Reload the log after each change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles]);

  function openRole(r: Role) {
    setFormErr("");
    setDraft({
      id: r.system ? undefined : r.id,
      system: r.system,
      name: r.name,
      description: r.description,
      permissions: r.permissions,
      members: r.members,
    });
  }

  function duplicate(from: Draft) {
    setFormErr("");
    setDraft({
      system: false,
      name: `${from.name} (copy)`,
      description: from.description,
      // Only what the editor holds can be copied over.
      permissions: from.permissions.filter((p) => permissions.includes(p)),
      members: 0,
      baseName: from.name,
    });
  }

  function newRole() {
    setFormErr("");
    setDraft({ system: false, name: "", description: "", permissions: [], members: 0 });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || draft.system) return;
    const name = draft.name.trim().replace(/\s+/g, " ");
    if (name.length < 2) return setFormErr("Give the role a name of at least 2 characters.");
    if (!draft.permissions.length) return setFormErr("Choose at least one thing this role can do.");
    setBusy("save");
    setFormErr("");
    try {
      const body = JSON.stringify({
        name,
        description: draft.description.trim(),
        permissions: draft.permissions,
      });
      if (draft.id) {
        await staffApi(`/api/roles/${draft.id}`, { method: "PATCH", body });
        toast.success(
          draft.members
            ? `${name} saved. ${draft.members === 1 ? "1 person has" : `${draft.members} people have`} the new access now.`
            : `${name} saved.`
        );
      } else {
        await staffApi("/api/roles", { method: "POST", body });
        toast.success(`${name} is ready. Give it to someone on the Staff page.`);
      }
      setDraft(null);
      await load();
    } catch (e) {
      setFormErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!draft?.id) return;
    const ok = await confirm({
      title: `Delete ${draft.name}?`,
      body: "The role is removed for good. Nobody has it, so no one loses access.",
      confirm: "Delete role",
      tone: "danger",
    });
    if (!ok) return;
    setBusy("delete");
    try {
      await staffApi(`/api/roles/${draft.id}`, { method: "DELETE" });
      toast.info(`${draft.name} deleted.`);
      setDraft(null);
      await load();
    } catch (e) {
      setFormErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  const system = roles?.filter((r) => r.system) || [];
  const custom = roles?.filter((r) => !r.system) || [];
  const editable =
    !!draft && !draft.system && (draft.id ? can("roles.update") : can("roles.create"));

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="Choose which sections each role opens and what it can do there. Changes apply straight away."
        actions={
          can("roles.create") ? (
            <Button leading={<IconPlus size={18} />} onClick={newRole}>
              New role
            </Button>
          ) : undefined
        }
      />
      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}

      {roles === null ? (
        <SkeletonRows rows={5} height={76} />
      ) : (
        <>
          <h2 className="dash-section-title mb-3">Built-in roles</h2>
          <RoleList roles={system} total={total} onOpen={openRole} />

          <h2 className="dash-section-title mb-3 mt-10">Custom roles</h2>
          {custom.length ? (
            <RoleList roles={custom} total={total} onOpen={openRole} />
          ) : (
            <EmptyState
              icon={<IconKey size={26} />}
              title="No custom roles yet"
              action={
                can("roles.create") ? (
                  <Button variant="soft" onClick={newRole}>
                    Create a role
                  </Button>
                ) : undefined
              }
            >
              Make one for a job the built-in roles don&apos;t fit, like a head chef who can edit
              the menu, or a cashier who only takes payments.
            </EmptyState>
          )}

          {audit && audit.length ? (
            <>
              <h2 className="dash-section-title mb-3 mt-10">Recent access changes</h2>
              <ul className="u-surface dash-list overflow-hidden">
                {audit.map((a) => (
                  <li key={a.id} className="dash-row">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px]">
                        <span className="font-semibold">{a.actorName || "Someone"}</span>{" "}
                        {actionText[a.action] || a.action}{" "}
                        <span className="font-semibold">{a.targetName}</span>
                      </p>
                      <p className="text-[13px] text-slate">
                        {new Date(a.at).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                        {a.device ? ` · ${a.device}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}

      <Sheet
        open={!!draft}
        onClose={() => setDraft(null)}
        variant="sheet"
        title={
          !draft
            ? ""
            : draft.system
              ? draft.name
              : draft.id
                ? `Edit ${draft.name}`
                : draft.baseName
                  ? `New role from ${draft.baseName}`
                  : "New role"
        }
        description={
          draft?.system
            ? "Built-in roles can't be changed, so they stay right as Nibbl adds features. Duplicate one to make your own version."
            : "Tick what this role can do. Seeing a section is included with anything else in it."
        }
      >
        {draft ? (
          <form onSubmit={save} className="grid gap-5" noValidate>
            {!draft.system ? (
              <>
                <Field
                  label="Name"
                  error={formErr && draft.name.trim().length < 2 ? formErr : undefined}
                >
                  <Input
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    maxLength={40}
                    placeholder="Head chef"
                    readOnly={!editable}
                    data-autofocus
                  />
                </Field>
                <Field label="Description" hint="Optional. Helps whoever assigns it.">
                  <Textarea
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    maxLength={200}
                    rows={2}
                    readOnly={!editable}
                  />
                </Field>
              </>
            ) : null}

            {draft.members > 0 && editable ? (
              <Alert tone="info">
                {draft.members === 1 ? "1 person has" : `${draft.members} people have`} this role.
                Your changes apply to them as soon as you save.
              </Alert>
            ) : null}

            <PermissionMatrix
              modules={modules}
              value={draft.permissions}
              onChange={(permissions) => setDraft({ ...draft, permissions })}
              grantable={permissions}
              readOnly={!editable}
            />

            {formErr && draft.name.trim().length >= 2 ? (
              <Alert tone="error">{formErr}</Alert>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              {editable ? (
                <Button type="submit" size="lg" block loading={busy === "save"}>
                  {draft.id ? "Save changes" : "Create role"}
                </Button>
              ) : null}
              {draft.system && can("roles.create") ? (
                <Button
                  type="button"
                  size="lg"
                  variant="soft"
                  block
                  onClick={() => duplicate(draft)}
                >
                  Duplicate as a custom role
                </Button>
              ) : null}
              {draft.id && can("roles.delete") ? (
                <Button
                  type="button"
                  size="lg"
                  variant="ghost"
                  block
                  loading={busy === "delete"}
                  disabled={draft.members > 0}
                  onClick={remove}
                >
                  {draft.members > 0 ? "In use, can't delete" : "Delete role"}
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}

function RoleList({
  roles,
  total,
  onOpen,
}: {
  roles: Role[];
  total: number;
  onOpen: (r: Role) => void;
}) {
  return (
    <ul className="u-surface dash-list overflow-hidden">
      {roles.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onOpen(r)}
            className="dash-row w-full text-left"
            aria-label={`${r.name}: ${r.permissions.length} of ${total} permissions, ${r.members} ${r.members === 1 ? "person" : "people"}`}
          >
            <span className="dash-avatar dash-avatar-sm" aria-hidden="true">
              <IconKey size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                <span className="truncate">{r.name}</span>
                {r.system ? <Badge>Built-in</Badge> : null}
              </p>
              <p className="line-clamp-2 text-[13px] text-slate">
                {r.description || `${r.permissions.length} permissions`}
              </p>
            </div>
            <div className="hidden shrink-0 text-right text-[13px] text-slate sm:block">
              <p className="font-mono">
                {r.permissions.length}/{total}
              </p>
              <p>
                {r.members} {r.members === 1 ? "person" : "people"}
              </p>
            </div>
            <IconChevronRight size={18} />
          </button>
        </li>
      ))}
    </ul>
  );
}
