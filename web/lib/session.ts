import { api, staffToken } from "@/lib/api";

export type InviteView = {
  restaurant: string;
  logoUrl?: string;
  brandColor?: string;
  brandAccent?: string;
  brandSurface?: string;
  name: string;
  email: string;
  role: string;
  invitedBy: string;
  expiresAt: string;
};

export type StaffAccount = {
  id: string;
  role: string;
  name: string;
  email: string;
  emailVerified: boolean;
  newsletter?: boolean;
  passwordChangedAt?: string;
  termsAcceptedAt?: string;
};

export type StaffSession = {
  token: string;
  staff: StaffAccount;
  restaurant: { id: string; name: string; plan: string; onboarding?: { completedAt?: string } };
  branches?: unknown[];
  /** Development only: the verification link, since email isn't sent locally. */
  devLink?: string;
};

/** Same keys the dashboard reads (see lib/api.ts staffToken and components/dash/Shell). */
export function saveSession(res: StaffSession) {
  localStorage.setItem("nibbl.staff.token", res.token);
  const { devLink: _devLink, ...profile } = res;
  localStorage.setItem("nibbl.staff.profile", JSON.stringify(profile));
  window.dispatchEvent(new Event("nibbl:profile"));
}

export function clearSession() {
  localStorage.removeItem("nibbl.staff.token");
  localStorage.removeItem("nibbl.staff.profile");
}

export function readSession(): Omit<StaffSession, "token"> | null {
  if (typeof window === "undefined" || !staffToken()) return null;
  try {
    return JSON.parse(localStorage.getItem("nibbl.staff.profile") || "null");
  } catch {
    return null;
  }
}

/** Only same-site paths are allowed after sign-in, so ?next= can't send someone to another site. */
export function safeNext(raw: string | null | undefined, fallback = "/dashboard") {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\"))
    return fallback;
  return raw;
}

/** Where someone goes once signed in: confirm email, then set up, then the dashboard. */
export function landingFor(s: Pick<StaffSession, "staff" | "restaurant">, next?: string | null) {
  if (s.staff.emailVerified === false) return "/verify-email";
  if (s.staff.role === "owner" && !s.restaurant.onboarding?.completedAt) return "/onboarding";
  return safeNext(next);
}

const post = <T>(path: string, body: unknown, token?: string) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body), token });

export const auth = {
  login: (email: string, password: string) =>
    post<StaffSession>("/api/auth/login", { email, password }),
  signup: (input: {
    restaurantName: string;
    name: string;
    email: string;
    password: string;
    currency: string;
    plan?: string;
    interval?: string;
    acceptTerms: boolean;
    newsletter: boolean;
  }) => post<StaffSession>("/api/auth/signup", input),
  forgot: (email: string) => post<{ devLink?: string }>("/api/auth/forgot", { email }),
  reset: (token: string, password: string) =>
    post<StaffSession>("/api/auth/reset", { token, password }),
  verify: (token: string) => post<StaffSession>("/api/auth/verify", { token }),
  invite: (token: string) => api<InviteView>(`/api/invites/${encodeURIComponent(token)}`),
  acceptInvite: (
    token: string,
    input: { password: string; acceptTerms: boolean; newsletter: boolean }
  ) => post<StaffSession>(`/api/invites/${encodeURIComponent(token)}/accept`, input),
  resendVerification: () => post<{ devLink?: string }>("/api/auth/verify/resend", {}, staffToken()),
  changeEmail: (email: string) =>
    api<StaffSession>("/api/auth/email", {
      method: "PATCH",
      body: JSON.stringify({ email }),
      token: staffToken(),
    }),
  me: () =>
    api<{ staff: StaffAccount; restaurant: StaffSession["restaurant"] }>("/api/me", {
      token: staffToken(),
    }),
  account: () => api<StaffAccount>("/api/account", { token: staffToken() }),
  changePassword: (current: string, password: string) =>
    post<StaffSession>("/api/auth/password", { current, password }, staffToken()),
  logoutAll: () => post<StaffSession>("/api/auth/logout-all", {}, staffToken()),
  newsletter: (on: boolean) =>
    api<StaffAccount>("/api/account/newsletter", {
      method: "PUT",
      body: JSON.stringify({ on }),
      token: staffToken(),
    }),
  support: (input: {
    name: string;
    email: string;
    topic: string;
    message: string;
    website: string;
  }) => post<{ message: string }>("/api/support", input),
};
