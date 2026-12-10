import { API } from "./format";

export type ID = string;

/** An API refusal. `code` is stable ("forbidden", "email_unverified");
 *  `permission` names what was missing on a 403. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly permission?: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T>(
  path: string,
  opts: RequestInit & { token?: string } = {}
): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers as Record<string, string>) };
  if (opts.body && !(opts.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${API}${path}`, { ...opts, headers, cache: "no-store" });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (!res.ok) {
        if (res.status === 404) {
          throw new Error(
            `API route not found (${path}). Restart the backend API server if it was recently updated.`
          );
        }
        throw new Error(`Server error (${res.status}). Please try again.`);
      }
      throw new Error("The server returned an unexpected response. Please try again.");
    }
  }
  if (!res.ok) {
    staffSessionGuard(res.status, data, opts.token);
    const body = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
    const msg =
      typeof body.error === "string"
        ? body.error
        : res.status === 404
          ? "We couldn't find that."
          : "That didn't go through. Please try again.";
    throw new ApiError(
      msg,
      res.status,
      typeof body.code === "string" ? body.code : undefined,
      typeof body.permission === "string" ? body.permission : undefined
    );
  }
  return data as T;
}

export function staffToken() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("nibbl.staff.token") || "";
}

export function guestKey(table: string) {
  return `nibbl.guest.${table}`;
}

export function saveGuest(table: string, token: string, name: string) {
  localStorage.setItem(guestKey(table), JSON.stringify({ token, name }));
}

export function loadGuest(table: string): { token: string; name: string } | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(guestKey(table));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * A staff request that comes back signed out or unconfirmed leaves the page:
 * 401 → sign in again (after a password change or "sign out everywhere"),
 * 403 email_unverified → confirm the email first.
 */
function staffSessionGuard(status: number, data: unknown, token?: string) {
  if (typeof window === "undefined" || !token || token !== staffToken()) return;
  const here = window.location.pathname + window.location.search;
  if (status === 401) {
    localStorage.removeItem("nibbl.staff.token");
    localStorage.removeItem("nibbl.staff.profile");
    if (!here.startsWith("/login")) {
      window.location.assign(`/login?reason=signed-out&next=${encodeURIComponent(here)}`);
    }
  } else if (
    status === 403 &&
    data &&
    typeof data === "object" &&
    "code" in data &&
    data.code === "email_unverified" &&
    !here.startsWith("/verify-email")
  ) {
    window.location.assign("/verify-email");
  }
}
