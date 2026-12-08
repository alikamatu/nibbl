"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import { api, staffToken } from "@/lib/api";

export type Profile = { token: string; staff: { role: string; name: string }; restaurant: { id: string; name: string; plan: string; currency?: string } };

const links = [
  ["/dashboard", "Orders", "all"],
  ["/dashboard/calls", "Calls", "floor"],
  ["/dashboard/tables", "Tables", "floor"],
  ["/dashboard/branches", "Branches", "owner"],
  ["/dashboard/menu", "Menu", "manage"],
  ["/dashboard/coupons", "Coupons", "manage"],
  ["/dashboard/customers", "Customers", "manage"],
  ["/dashboard/campaigns", "Campaigns", "growth"],
  ["/dashboard/analytics", "Analytics", "pro"],
  ["/dashboard/receipts", "Receipts", "floor"],
  ["/dashboard/feedback", "Feedback", "manage"],
  ["/dashboard/staff", "Staff", "owner"],
  ["/dashboard/settings", "Settings", "owner"],
];

export function useStaff() {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    const raw = localStorage.getItem("nibbl.staff.profile");
    if (!raw || !staffToken()) return;
    try { setProfile(JSON.parse(raw)); } catch { /* ignore */ }
  }, []);
  return profile;
}

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const profile = useStaff();
  const role = profile?.staff.role || "";
  const plan = profile?.restaurant.plan || "starter";
  const rank = plan === "pro" ? 3 : plan === "growth" ? 2 : 1;
  useEffect(() => { if (typeof window !== "undefined" && !staffToken()) router.replace("/login"); }, [router]);
  function allow(need: string) {
    if (role === "kitchen") return need === "all";
    if (role === "waiter") return need === "all" || need === "floor";
    if (need === "owner") return role === "owner";
    if (need === "growth") return rank >= 2 && (role === "owner" || role === "manager");
    if (need === "pro") return rank >= 3 && (role === "owner" || role === "manager");
    if (need === "manage") return role === "owner" || role === "manager";
    return true;
  }
  return (
    <div className="min-h-screen bg-paper md:grid md:grid-cols-[240px_1fr]">
      <aside className="bg-midnight text-white md:min-h-screen">
        <div className="px-5 py-6"><Logo variant="dark" className="h-7 w-auto" /></div>
        <p className="px-5 text-sm text-mist">{profile?.restaurant.name}</p>
        <p className="px-5 pb-4 text-xs uppercase tracking-widest text-lime">{profile?.restaurant.plan}</p>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-4 md:block">
          {links.filter((l) => allow(l[2])).map(([href, label]) => (
            <Link key={href} href={href} className={`block whitespace-nowrap rounded-lg px-3 py-2 text-sm ${path === href ? "bg-scan text-white" : "text-white/80"}`}>{label}</Link>
          ))}
        </nav>
      </aside>
      <div className="px-5 py-6 md:px-8">{children}</div>
    </div>
  );
}

export function useCurrency() {
  return useStaff()?.restaurant.currency || "GHS";
}

export function useToken() {
  const [token, setToken] = useState("");
  useEffect(() => setToken(staffToken()), []);
  return token;
}

export async function staffApi<T>(path: string, opts: RequestInit = {}) {
  return api<T>(path, { ...opts, token: staffToken() });
}
