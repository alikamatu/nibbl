"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Permissions are "module.action", e.g. "menu.update". The API is the
 * authority and checks every request; this only decides what to show, so a
 * hidden button is a convenience, never the protection.
 */
export type Perm = `${string}.${string}`;

export type PermAction = { key: string; label: string; sensitive?: boolean };
export type PermModule = {
  key: string;
  label: string;
  group: string;
  help: string;
  actions: PermAction[];
};

export type Role = {
  id: string;
  key: string;
  name: string;
  description: string;
  permissions: string[];
  system: boolean;
  members: number;
  updatedAt?: string;
  assignable: boolean;
};

type Access = { role: string; roleName: string; branchId: string; permissions: string[] };

const PROFILE = "nibbl.staff.profile";

function readAccess(): Access | null {
  if (typeof window === "undefined") return null;
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE) || "null");
    if (!p) return null;
    const rawBranch = typeof p.staff?.branchId === "string" ? p.staff.branchId : "";
    const branchId = rawBranch === "000000000000000000000000" ? "" : rawBranch;
    return {
      role: p.staff?.role || "",
      roleName: p.roleName || "",
      branchId,
      permissions: Array.isArray(p.permissions) ? p.permissions : [],
    };
  } catch {
    return null;
  }
}

/** Stores fresh access from /api/me or a sign-in, and tells open pages. */
export function saveAccess(a: {
  permissions?: string[];
  roleName?: string;
  role?: string;
  branchId?: string;
}) {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE) || "null");
    if (!p) return;
    const nextBranch =
      a.branchId !== undefined
        ? a.branchId === "000000000000000000000000"
          ? ""
          : a.branchId
        : p.staff?.branchId;
    const next = {
      ...p,
      permissions: a.permissions ?? p.permissions,
      roleName: a.roleName ?? p.roleName,
      staff: { ...p.staff, role: a.role ?? p.staff?.role, branchId: nextBranch },
    };
    if (JSON.stringify(next) === JSON.stringify(p)) return;
    localStorage.setItem(PROFILE, JSON.stringify(next));
    window.dispatchEvent(new Event("nibbl:profile"));
  } catch {
    /* ignore a broken cache; /api/me rewrites it */
  }
}

export function hasPerm(perms: readonly string[] | undefined, p: string) {
  return !!perms && perms.includes(p);
}

/** What the signed-in person can do. `ready` is false until it's read. */
export function useAccess() {
  const [access, setAccess] = useState<Access | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const read = () => {
      setAccess(readAccess());
      setReady(true);
    };
    read();
    window.addEventListener("nibbl:profile", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("nibbl:profile", read);
      window.removeEventListener("storage", read);
    };
  }, []);
  const perms = access?.permissions;
  const isOwner = access?.role === "owner";
  const branchId = access?.branchId || "";
  return {
    ready,
    role: access?.role || "",
    roleName: access?.roleName || "",
    branchId,
    canSeeAllBranches: isOwner || !branchId,
    permissions: perms || [],
    isOwner,
    can: (p: string) => hasPerm(perms, p),
    canAny: (...ps: string[]) => ps.some((p) => hasPerm(perms, p)),
  };
}

/** Renders children only when the person holds `perm` (or any of `any`). */
export function Can({
  perm,
  any,
  fallback = null,
  children,
}: {
  perm?: string;
  any?: string[];
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { can, canAny, ready } = useAccess();
  if (!ready) return null;
  const ok = perm ? can(perm) : any ? canAny(...any) : false;
  return <>{ok ? children : fallback}</>;
}
