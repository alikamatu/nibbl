import { API } from "./format";

export type ID = string;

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
    const msg =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : res.status === 404
          ? "We couldn't find that."
          : "That didn't go through. Please try again.";
    throw new Error(msg);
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
