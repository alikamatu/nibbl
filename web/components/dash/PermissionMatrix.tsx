"use client";

import { Badge, Checkbox } from "@/components/ui";
import type { PermModule } from "@/lib/rbac";

/**
 * Pick what a role can do, area by area. Seeing an area ("view") is implied
 * by any other action in it, the same rule the API applies. Actions the
 * editor doesn't hold are locked: you can't hand out access you don't have.
 */
export function PermissionMatrix({
  modules,
  value,
  onChange,
  grantable,
  readOnly,
}: {
  modules: PermModule[];
  value: string[];
  onChange?: (next: string[]) => void;
  /** Permissions the editor may grant. Others are shown but locked. */
  grantable: string[];
  readOnly?: boolean;
}) {
  const has = new Set(value);
  const mine = new Set(grantable);
  const groups = modules.reduce<Record<string, PermModule[]>>((acc, m) => {
    (acc[m.group] ||= []).push(m);
    return acc;
  }, {});

  function set(next: Set<string>) {
    onChange?.(
      modules.flatMap((m) => m.actions.map((a) => `${m.key}.${a.key}`)).filter((p) => next.has(p))
    );
  }

  function toggle(m: PermModule, action: string, on: boolean) {
    const next = new Set(has);
    const p = `${m.key}.${action}`;
    if (on) {
      next.add(p);
      next.add(`${m.key}.view`);
    } else if (action === "view") {
      // Taking away "see" takes away everything in the area.
      m.actions.forEach((a) => next.delete(`${m.key}.${a.key}`));
    } else {
      next.delete(p);
    }
    set(next);
  }

  function toggleModule(m: PermModule, on: boolean) {
    const next = new Set(has);
    m.actions.forEach((a) => {
      const p = `${m.key}.${a.key}`;
      if (!mine.has(p)) return;
      if (on) next.add(p);
      else next.delete(p);
    });
    set(next);
  }

  return (
    <div className="grid gap-6">
      {Object.entries(groups).map(([group, mods]) => (
        <section key={group} aria-label={group}>
          <h3 className="label mb-2 text-slate">{group}</h3>
          <ul className="grid gap-3">
            {mods.map((m) => {
              const keys = m.actions.map((a) => `${m.key}.${a.key}`);
              const count = keys.filter((p) => has.has(p)).length;
              const editable = keys.filter((p) => mine.has(p));
              return (
                <li key={m.key} className="u-surface overflow-hidden">
                  <div className="flex items-center gap-3 border-b border-[rgba(11,31,51,0.08)] px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <Checkbox
                        label={<span className="font-semibold">{m.label}</span>}
                        description={m.help}
                        checked={count > 0 && count === keys.length}
                        indeterminate={count > 0 && count < keys.length}
                        disabled={readOnly || editable.length === 0}
                        onChange={(on) => toggleModule(m, on)}
                      />
                    </div>
                    <Badge tone={count ? "blue" : "neutral"}>
                      {count}/{keys.length}
                    </Badge>
                  </div>
                  <ul className="grid gap-1 px-4 py-3 sm:grid-cols-2">
                    {m.actions.map((a) => {
                      const p = `${m.key}.${a.key}`;
                      const locked = !mine.has(p);
                      // "See" is required while anything else in the area is on.
                      const implied = a.key === "view" && keys.some((k) => k !== p && has.has(k));
                      return (
                        <li key={p}>
                          <Checkbox
                            label={a.label}
                            description={
                              locked && !readOnly
                                ? "You don't have this yourself"
                                : implied && !readOnly
                                  ? "Needed for the other actions here"
                                  : undefined
                            }
                            aside={a.sensitive ? <Badge tone="amber">Sensitive</Badge> : undefined}
                            checked={has.has(p)}
                            disabled={readOnly || locked || implied}
                            onChange={(on) => toggle(m, a.key, on)}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
