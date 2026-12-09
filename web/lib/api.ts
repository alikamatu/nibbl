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
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.error || "That didn't go through. Please try again.");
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
