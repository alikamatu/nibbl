"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { LiveAlertCenter, clearLiveAlertsStorage } from "@/components/dash/LiveAlertCenter";
import { Badge, Button, EmptyState, Sheet, useConfirm } from "@/components/ui";
import {
  IconBranches,
  IconCalls,
  IconChart,
  IconChat,
  IconKitchen,
  IconLogout,
  IconMegaphone,
  IconMenuBook,
  IconChevronRight,
  IconMore,
  IconOrders,
  IconReceipt,
  IconSettings,
  IconBag,
  IconBike,
  IconKey,
  IconLock,
  IconShield,
  IconStaff,
  IconTables,
  IconTicket,
  IconUsers,
} from "@/components/ui/icons";
import { api, staffToken } from "@/lib/api";
import { saveAccess, useAccess } from "@/lib/rbac";
import { syncCachedRestaurant, type DayHours, type RestaurantProfile } from "@/lib/profile";
import "./dash.css";

export type Profile = {
  token: string;
  staff: { role: string; name: string; email?: string; branchId?: string };
  restaurant: {
    id: string;
    name: string;
    plan: string;
    currency?: string;
    logoUrl?: string;
    timezone?: string;
    hours?: DayHours[];
  };
};

/** perm is what opening the tab needs (null: everyone); anyPerms allows any listed permission; plan is the plan it's part of. */
type NavLink = {
  href: string;
  label: string;
  perm: string | null;
  anyPerms?: string[];
  plan?: "growth" | "pro";
  icon: ComponentType<{ size?: number }>;
};

const groups: { title: string; links: NavLink[] }[] = [
  {
    title: "Service",
    links: [
      {
        href: "/dashboard/overview",
        label: "Overview",
        perm: null,
        anyPerms: ["analytics.view", "receipts.statements"],
        icon: IconChart,
      },
      {
        href: "/dashboard/reports",
        label: "Monthly reports",
        perm: null,
        anyPerms: ["analytics.view", "receipts.statements"],
        icon: IconReceipt,
      },
      { href: "/dashboard", label: "Orders", perm: "orders.view", icon: IconOrders },
      { href: "/dashboard/floor", label: "Floor & POS", perm: "orders.view", icon: IconTables },
      { href: "/kitchen", label: "Kitchen Display", perm: "orders.view", icon: IconKitchen },
      { href: "/dashboard/calls", label: "Calls", perm: "calls.view", icon: IconCalls },
      {
        href: "/dashboard/deliveries",
        label: "Deliveries",
        perm: "deliveries.view",
        icon: IconBike,
      },
      { href: "/dashboard/online", label: "Online ordering", perm: "online.view", icon: IconBag },
      { href: "/dashboard/tables", label: "Tables", perm: "tables.view", icon: IconTables },
      { href: "/dashboard/receipts", label: "Receipts", perm: "receipts.view", icon: IconReceipt },
    ],
  },
  {
    title: "Menu & offers",
    links: [
      { href: "/dashboard/menu", label: "Menu", perm: "menu.view", icon: IconMenuBook },
      { href: "/dashboard/coupons", label: "Coupons", perm: "coupons.view", icon: IconTicket },
    ],
  },
  {
    title: "Guests",
    links: [
      { href: "/dashboard/customers", label: "Customers", perm: "customers.view", icon: IconUsers },
      {
        href: "/dashboard/campaigns",
        label: "Campaigns",
        perm: "campaigns.view",
        plan: "growth",
        icon: IconMegaphone,
      },
      { href: "/dashboard/feedback", label: "Feedback", perm: "feedback.view", icon: IconChat },
      {
        href: "/dashboard/analytics",
        label: "Analytics",
        perm: "analytics.view",
        plan: "pro",
        icon: IconChart,
      },
    ],
  },
  {
    title: "Business",
    links: [
      { href: "/dashboard/branches", label: "Branches", perm: "branches.view", icon: IconBranches },
      { href: "/dashboard/staff", label: "Staff", perm: "staff.view", icon: IconStaff },
      { href: "/dashboard/roles", label: "Roles", perm: "roles.view", icon: IconKey },
      { href: "/dashboard/settings", label: "Settings", perm: "settings.view", icon: IconSettings },
      { href: "/dashboard/account", label: "Account", perm: null, icon: IconShield },
    ],
  },
];

/** The order bottom tabs are picked in; the rest live under More. */
const tabPriority = [
  "/dashboard",
  "/dashboard/floor",
  "/dashboard/calls",
  "/dashboard/deliveries",
  "/dashboard/menu",
  "/dashboard/receipts",
];

/** The tab a path belongs to: the longest matching href. */
function sectionFor(path: string) {
  let best: NavLink | undefined;
  for (const l of groups.flatMap((g) => g.links)) {
    if (isActive(path, l.href) && (!best || l.href.length > best.href.length)) best = l;
  }
  return best;
}

export function useStaff() {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    const read = () => {
      const raw = localStorage.getItem("nibbl.staff.profile");
      if (!raw || !staffToken()) return;
      try {
        setProfile(JSON.parse(raw));
      } catch {
        /* ignore */
      }
    };
    read();
    window.addEventListener("nibbl:profile", read);
    return () => window.removeEventListener("nibbl:profile", read);
  }, []);
  return profile;
}

function isActive(path: string, href: string) {
  return href === "/dashboard" ? path === href : path === href || path.startsWith(`${href}/`);
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const confirm = useConfirm();
  const profile = useStaff();
  const [more, setMore] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const access = useAccess();
  const plan = profile?.restaurant.plan || "starter";
  const rank = plan === "pro" ? 3 : plan === "growth" ? 2 : 1;

  useEffect(() => {
    if (!staffToken()) {
      router.replace(`/login?next=${encodeURIComponent(path)}`);
      return;
    }
    // Keep the venue avatar, logo, name, and plan synced with the backend.
    staffApi<{
      restaurant: RestaurantProfile;
      staff?: { emailVerified?: boolean; branchId?: string };
      role?: string;
      roleName?: string;
      permissions?: string[];
    }>("/api/me")
      .then((me) => {
        // Unconfirmed emails finish signing up first.
        if (me.staff && me.staff.emailVerified === false) {
          router.replace("/verify-email");
          return;
        }
        syncCachedRestaurant(me.restaurant);
        // Access can change at any time: the server's answer wins.
        saveAccess({
          permissions: me.permissions ?? [],
          roleName: me.roleName,
          role: me.role,
          branchId: me.staff?.branchId ?? "",
        });
      })
      .catch(() => {
        /* non-blocking */
      });
    // Only on first load: the token doesn't change while the dashboard is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setMore(false);
    window.scrollTo({ top: 0 });
  }, [path]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    // Lift toasts above the bottom tab bar on phones.
    document.documentElement.style.setProperty("--toast-offset", "72px");
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.documentElement.style.removeProperty("--toast-offset");
    };
  }, []);

  const perms = access.permissions;
  const isOwner = access.isOwner;
  const allowed = useMemo(() => {
    const hasLinkPerm = (l: NavLink) => {
      if (l.anyPerms && l.anyPerms.length > 0) {
        return isOwner || l.anyPerms.some((p) => perms.includes(p));
      }
      return l.perm === null || perms.includes(l.perm);
    };
    const allow = (l: NavLink) => hasLinkPerm(l) && (!l.plan || rank >= (l.plan === "pro" ? 3 : 2));
    return groups
      .map((g) => ({ ...g, links: g.links.filter(allow) }))
      .filter((g) => g.links.length);
  }, [perms, isOwner, rank]);

  // A page the person can't open shows why instead of failing request by request.
  // Plan limits are left to each page, which explains the upgrade.
  const section = sectionFor(path);
  const blocked =
    access.ready &&
    !!section &&
    (section.anyPerms?.length
      ? !isOwner && !section.anyPerms.some((p) => perms.includes(p))
      : !!section.perm && !perms.includes(section.perm));
  const home = allowed.flatMap((g) => g.links)[0]?.href;
  useEffect(() => {
    // The Orders board is the default landing page; send people without it to their first tab.
    if (blocked && path === "/dashboard" && home && home !== "/dashboard") router.replace(home);
  }, [blocked, path, home, router]);

  const flat = allowed.flatMap((g) => g.links);
  const tabs = tabPriority
    .map((h) => flat.find((l) => l.href === h))
    .filter((l): l is NavLink => !!l)
    .slice(0, flat.length > 4 ? 4 : 5);
  const overflow = flat.length > tabs.length;
  const inMore = overflow && !tabs.some((t) => isActive(path, t.href));

  async function signOut() {
    const ok = await confirm({
      title: "Sign out of Nibbl?",
      body: "You'll need your email and password to sign back in on this device.",
      confirm: "Sign out",
    });
    if (!ok) return;
    localStorage.removeItem("nibbl.staff.token");
    localStorage.removeItem("nibbl.staff.profile");
    clearLiveAlertsStorage();
    router.replace("/login");
  }

  const venue = profile?.restaurant.name || "Your restaurant";
  const logoUrl = profile?.restaurant.logoUrl || "";
  const initial = venue.trim().charAt(0).toUpperCase() || "N";

  return (
    <div className="dash">
      <LiveAlertCenter currency={profile?.restaurant.currency || "GHS"} />
      <aside className="dash-side" aria-label="Dashboard">
        <Link href="/dashboard" className="px-3 pt-1" aria-label="Nibbl dashboard home">
          <Logo className="h-7 w-auto" />
        </Link>
        <div className="dash-venue">
          <span className="dash-avatar overflow-hidden" aria-hidden="true">
            {logoUrl ? (
              <img src={logoUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              initial
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold leading-5">{venue}</p>
            <p className="mt-0.5 text-[13px] leading-4 text-slate">
              {access.roleName || "Team member"}
            </p>
          </div>
          <Badge tone={plan === "pro" ? "dark" : plan === "growth" ? "blue" : "neutral"}>
            <span className="capitalize">{plan}</span>
          </Badge>
        </div>
        <nav className="grid gap-5" aria-label="Sections">
          {allowed.map((g) => (
            <div key={g.title}>
              <p className="dash-group-title">{g.title}</p>
              <ul className="grid gap-0.5">
                {g.links.map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="dash-link"
                      aria-current={isActive(path, l.href) ? "page" : undefined}
                    >
                      <l.icon size={20} />
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="mt-auto grid gap-1 pt-4">
          <p className="truncate px-3 text-[13px] text-slate">{profile?.staff.name}</p>
          <button type="button" className="dash-link w-full" onClick={signOut}>
            <IconLogout size={20} />
            Sign out
          </button>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="dash-top" data-scrolled={scrolled || undefined}>
          <Link href="/dashboard" className="flex min-w-0 items-center gap-3">
            <span className="dash-avatar dash-avatar-sm overflow-hidden" aria-hidden="true">
              {logoUrl ? (
                <img src={logoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                initial
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold leading-5">{venue}</span>
              <span className="block text-[12px] capitalize leading-4 text-slate">
                {access.roleName || "Team member"} · {plan}
              </span>
            </span>
          </Link>
          <Button
            variant="soft"
            size="sm"
            icon
            aria-label="Account and all sections"
            onClick={() => setMore(true)}
          >
            <IconMore size={20} />
          </Button>
        </header>

        <main id="main" className="dash-main">
          <div key={path} className="dash-page u-enter">
            {blocked ? (
              <NoAccess section={section!.label} />
            ) : access.ready || !section?.perm ? (
              children
            ) : null}
          </div>
        </main>
      </div>

      <nav className="dash-tabs" aria-label="Sections">
        {tabs.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="dash-tab"
            aria-current={isActive(path, t.href) ? "page" : undefined}
          >
            <span className="dash-tab-icon">
              <t.icon size={22} />
            </span>
            <span>{t.label}</span>
          </Link>
        ))}
        {overflow ? (
          <button
            type="button"
            className="dash-tab"
            aria-current={inMore ? "page" : undefined}
            aria-haspopup="dialog"
            onClick={() => setMore(true)}
          >
            <span className="dash-tab-icon">
              <IconMore size={22} />
            </span>
            <span>More</span>
          </button>
        ) : null}
      </nav>

      <Sheet open={more} onClose={() => setMore(false)} title={venue} variant="sheet">
        <nav aria-label="All sections" className="grid gap-5 pb-2">
          {allowed.map((g) => (
            <div key={g.title}>
              <p className="dash-group-title !mx-1">{g.title}</p>
              <ul className="dash-menu">
                {g.links.map((l) => {
                  const on = isActive(path, l.href);
                  return (
                    <li key={l.href}>
                      <Link
                        href={l.href}
                        aria-current={on ? "page" : undefined}
                        className="dash-menu-row"
                      >
                        <span className="dash-menu-icon">
                          <l.icon size={18} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{l.label}</span>
                        <IconChevronRight size={18} className="shrink-0 text-slate/60" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <Button variant="danger" block leading={<IconLogout size={18} />} onClick={signOut}>
            Sign out
          </Button>
        </nav>
      </Sheet>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="dash-head">
      <div className="min-w-0">
        {eyebrow ? <p className="label mb-3 text-scan">{eyebrow}</p> : null}
        <h1 className="dash-title">{title}</h1>
        {description ? <p className="dash-lead">{description}</p> : null}
      </div>
      {actions ? <div className="dash-actions">{actions}</div> : null}
    </header>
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

/** Fetches a file with the staff token and saves it. */
export async function downloadFile(url: string, name: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${staffToken()}` } });
  if (!res.ok) throw new Error("That file isn't ready. Please try again.");
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** The error text to show for a failed request. */
export function errText(e: unknown) {
  return e instanceof Error ? e.message : "That didn't go through. Please try again.";
}

function NoAccess({ section }: { section: string }) {
  return (
    <EmptyState icon={<IconLock size={22} />} title={`You don't have access to ${section}`}>
      Your role doesn&apos;t include this section. If you need it, ask the restaurant owner to
      update your role.
    </EmptyState>
  );
}
