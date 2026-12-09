import { api } from "@/lib/api";

export type StaffSession = {
  token: string;
  staff: { id: string; role: string; name: string; email: string };
  restaurant: { id: string; name: string; plan: string };
};

/** Same keys the dashboard reads (see lib/api.ts staffToken and components/dash/Shell). */
export function saveSession(res: StaffSession) {
  localStorage.setItem("nibbl.staff.token", res.token);
  localStorage.setItem("nibbl.staff.profile", JSON.stringify(res));
}

/** Only same-site paths are allowed after sign-in, so ?next= can't send someone to another site. */
export function safeNext(raw: string | null | undefined, fallback = "/dashboard") {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\"))
    return fallback;
  return raw;
}

export const auth = {
  login: (email: string, password: string) =>
    api<StaffSession>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  signup: (input: {
    restaurantName: string;
    name: string;
    email: string;
    password: string;
    currency: string;
  }) => api<StaffSession>("/api/auth/signup", { method: "POST", body: JSON.stringify(input) }),
  forgot: (email: string) =>
    api<{ devLink?: string }>("/api/auth/forgot", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  reset: (token: string, password: string) =>
    api<StaffSession>("/api/auth/reset", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    }),
};
