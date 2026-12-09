"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Logo } from "@/components/Logo";
import { Arrow, Mark } from "@/components/home/Visuals";
import { FeatureIcon } from "@/components/site/FeatureIcon";
import { features, site } from "@/lib/site";

const links = [
  { label: "How it works", href: "/#how" },
  { label: "Pricing", href: "/pricing" },
  { label: "About", href: "/about" },
];

export function SiteNav() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [product, setProduct] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [mobileProduct, setMobileProduct] = useState(false);
  const closeTimer = useRef<number>();
  const productRef = useRef<HTMLDivElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const sheetId = useId();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Close everything when the page changes.
  useEffect(() => {
    setProduct(false);
    setMobile(false);
    setMobileProduct(false);
  }, [pathname]);

  // Lock the page behind the mobile sheet; Escape closes menus and returns focus.
  useEffect(() => {
    const html = document.documentElement;
    html.style.overflow = mobile ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (mobile) {
        setMobile(false);
        menuBtn.current?.focus();
      }
      setProduct(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      html.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [mobile]);

  // A closed sheet is inert: nothing in it can be focused or read out.
  useEffect(() => {
    sheetRef.current?.toggleAttribute("inert", !mobile);
  }, [mobile]);

  // Close the desktop panel on an outside click.
  useEffect(() => {
    if (!product) return;
    const onDown = (e: PointerEvent) => {
      if (!productRef.current?.contains(e.target as Node)) setProduct(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [product]);

  const openSoon = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    setProduct(true);
  }, []);
  const closeSoon = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setProduct(false), 140);
  }, []);

  const isActive = (href: string) =>
    !href.includes("#") && (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const solid = scrolled || mobile;

  return (
    <header
      className="nav fixed inset-x-0 top-0 z-50 px-3 md:px-6"
      data-scrolled={solid ? "true" : "false"}
    >
      <div className="nav-shell mx-auto flex items-center justify-between gap-3">
        <Link
          href="/"
          aria-label={`${site.name} home`}
          className="relative z-10 shrink-0 rounded-full"
        >
          <Logo className="h-7 w-auto md:h-8" />
        </Link>

        <nav
          aria-label="Main"
          className="hidden items-center gap-1 text-[15px] font-medium lg:flex"
        >
          <div
            ref={productRef}
            className="relative"
            onPointerEnter={openSoon}
            onPointerLeave={closeSoon}
          >
            <button
              type="button"
              className="nav-link inline-flex gap-1.5"
              aria-expanded={product}
              aria-controls={panelId}
              onClick={() => setProduct((v) => !v)}
            >
              Product
              <svg
                viewBox="0 0 16 16"
                className={`h-3.5 w-3.5 transition-transform duration-300 ${product ? "rotate-180" : ""}`}
                aria-hidden="true"
              >
                <path
                  d="m4 6 4 4 4-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            <div
              id={panelId}
              className="mega"
              data-open={product ? "true" : "false"}
              aria-hidden={!product}
            >
              <div className="mega-inner">
                <div className="grid grid-cols-2 gap-1 p-2">
                  {features.map((f) => (
                    <Link
                      key={f.id}
                      href={`/#${f.id}`}
                      className="mega-item"
                      tabIndex={product ? 0 : -1}
                    >
                      <span className="mega-icon">
                        <FeatureIcon id={f.id} />
                      </span>
                      <span>
                        <span className="block text-[15px] font-semibold text-midnight">{f.t}</span>
                        <span className="block text-[13px] leading-5 text-slate">{f.short}</span>
                      </span>
                    </Link>
                  ))}
                </div>
                <Link href={site.demoTable} className="mega-promo" tabIndex={product ? 0 : -1}>
                  <Mark className="h-9 w-9" dark />
                  <span className="mt-auto block">
                    <span className="label block text-lime">Live demo</span>
                    <span className="mt-2 block font-heading text-2xl font-bold leading-tight tracking-[-0.03em] text-white">
                      Sit at table 12 at Olive &amp; Oak.
                    </span>
                    <span className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-white/90">
                      Open the menu <Arrow />
                    </span>
                  </span>
                </Link>
              </div>
            </div>
          </div>

          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="nav-link inline-flex"
              aria-current={isActive(l.href) ? "page" : undefined}
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="relative z-10 flex items-center gap-1.5 sm:gap-2">
          <Link
            href="/login"
            className="nav-link hidden sm:inline-flex"
            aria-current={pathname === "/login" ? "page" : undefined}
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="pill pill-dark hidden !px-5 !py-2.5 !text-[15px] xs:inline-flex"
          >
            Get started
          </Link>
          <button
            ref={menuBtn}
            type="button"
            className="burger lg:hidden"
            aria-label={mobile ? "Close menu" : "Open menu"}
            aria-expanded={mobile}
            aria-controls={sheetId}
            onClick={() => setMobile((v) => !v)}
            data-open={mobile ? "true" : "false"}
          >
            <span />
            <span />
          </button>
        </div>
      </div>

      {/* Mobile sheet */}
      <div
        id={sheetId}
        className="sheet lg:hidden"
        ref={sheetRef}
        data-open={mobile ? "true" : "false"}
        aria-hidden={!mobile}
      >
        <nav aria-label="Mobile" className="flex h-full flex-col overflow-y-auto px-6 pb-8 pt-28">
          <ul className="sheet-list">
            <li style={{ "--k": 0 } as React.CSSProperties}>
              <button
                type="button"
                className="sheet-link w-full"
                aria-expanded={mobileProduct}
                onClick={() => setMobileProduct((v) => !v)}
              >
                Product
                <svg
                  viewBox="0 0 16 16"
                  className={`h-6 w-6 transition-transform duration-300 ${mobileProduct ? "rotate-45" : ""}`}
                  aria-hidden="true"
                >
                  <path
                    d="M8 3v10M3 8h10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
              <div className="sheet-sub" data-open={mobileProduct ? "true" : "false"}>
                <div className="overflow-hidden">
                  <div className="grid gap-1 pb-4 pt-1">
                    {features.map((f) => (
                      <Link
                        key={f.id}
                        href={`/#${f.id}`}
                        onClick={() => setMobile(false)}
                        className="flex items-center gap-3 rounded-2xl px-2 py-2.5 text-[17px] font-medium text-midnight"
                      >
                        <span className="mega-icon">
                          <FeatureIcon id={f.id} />
                        </span>
                        {f.t}
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
            </li>
            {[...links, { label: "See a live table", href: site.demoTable }].map((l, i) => (
              <li key={l.href} style={{ "--k": i + 1 } as React.CSSProperties}>
                <Link
                  href={l.href}
                  onClick={() => setMobile(false)}
                  className="sheet-link"
                  aria-current={isActive(l.href) ? "page" : undefined}
                >
                  {l.label}
                  <Arrow className="h-6 w-6 opacity-40" />
                </Link>
              </li>
            ))}
          </ul>
          <div className="sheet-cta mt-auto grid gap-3 pt-10">
            <Link href="/signup" className="pill pill-blue pill-lg w-full">
              Get started
            </Link>
            <Link href="/login" className="pill pill-light pill-lg w-full">
              Sign in
            </Link>
          </div>
        </nav>
      </div>
    </header>
  );
}
