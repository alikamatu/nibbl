"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * One controller for the homepage's motion, so the page itself stays a server component.
 *
 * - [data-reveal]        gets class "in" when it scrolls into view
 * - [data-progress=mode] gets --p (0..1): "enter", "read" or "through"
 * - [data-parallax=n]    moves at n × its parent's distance from the viewport centre
 * - [data-stack]         its [data-stack-card] children get --s as the next card covers them
 * - [data-marquee]       scrolls its first child; scroll speed pushes it and flips it
 * - [data-spot]          gets --mx/--my under the pointer
 * - [data-magnetic]      leans toward the pointer
 */
export function HomeMotion() {
  // Re-scan the page after each client-side navigation.
  const pathname = usePathname();
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = window.matchMedia("(pointer: fine)").matches;
    const html = document.documentElement;
    const prevBehavior = html.style.scrollBehavior;
    html.style.scrollBehavior = "smooth";

    const q = (s: string) => Array.from(document.querySelectorAll<HTMLElement>(s));

    // Reveal on scroll
    const reveals = q("[data-reveal]");
    let io: IntersectionObserver | null = null;
    if (reduce) {
      reveals.forEach((el) => el.classList.add("in"));
    } else {
      io = new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            if (en.isIntersecting) {
              en.target.classList.add("in");
              io!.unobserve(en.target);
            }
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0 }
      );
      reveals.forEach((el) => io!.observe(el));
    }

    const progress = q("[data-progress]");
    const parallax = q("[data-parallax]");
    const stacks = q("[data-stack]").map((el) =>
      Array.from(el.querySelectorAll<HTMLElement>("[data-stack-card]"))
    );
    const marquees = q("[data-marquee]").map((el) => ({
      track: el.firstElementChild as HTMLElement,
      x: 0,
      dir: -1,
      base: parseFloat(el.dataset.marquee || "0.6") || 0.6,
    }));

    let lastY = window.scrollY;
    let vel = 0;
    let raf = 0;

    function tick() {
      const vh = window.innerHeight;
      const y = window.scrollY;
      const dy = y - lastY;
      lastY = y;
      vel += (dy - vel) * 0.12;

      if (!reduce) {
        for (const el of progress) {
          const r = el.getBoundingClientRect();
          if (r.bottom < -vh || r.top > vh * 2) continue;
          const mode = el.dataset.progress;
          let p: number;
          if (mode === "enter") p = (vh - r.top) / (vh * 0.85);
          else if (mode === "read") p = (vh * 0.85 - r.top) / (r.height + vh * 0.3);
          else p = (vh - r.top) / (r.height + vh);
          el.style.setProperty("--p", clamp01(p).toFixed(4));
        }

        for (const el of parallax) {
          const parent = el.parentElement;
          if (!parent) continue;
          const r = parent.getBoundingClientRect();
          if (r.bottom < -vh || r.top > vh * 2) continue;
          const speed = parseFloat(el.dataset.parallax || "0");
          const off = (r.top + r.height / 2 - vh / 2) * -speed;
          el.style.transform = `translate3d(0, ${off.toFixed(2)}px, 0)`;
        }

        for (const cards of stacks) {
          for (let i = 0; i < cards.length; i++) {
            const next = cards[i + 1];
            if (!next) {
              cards[i].style.setProperty("--s", "0");
              continue;
            }
            const a = cards[i].getBoundingClientRect();
            const b = next.getBoundingClientRect();
            const s = clamp01(1 - (b.top - a.top) / Math.max(1, a.height));
            cards[i].style.setProperty("--s", s.toFixed(4));
          }
        }

        for (const m of marquees) {
          if (!m.track) continue;
          if (Math.abs(vel) > 0.6) m.dir = vel > 0 ? -1 : 1;
          m.x += m.dir * (m.base + Math.min(14, Math.abs(vel) * 0.35));
          const half = m.track.scrollWidth / 2;
          if (half > 0) {
            if (m.x <= -half) m.x += half;
            if (m.x > 0) m.x -= half;
          }
          m.track.style.transform = `translate3d(${m.x.toFixed(2)}px, 0, 0)`;
        }
      }

      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);

    // Spotlight under the pointer
    function onMove(e: PointerEvent) {
      const t = (e.target as Element | null)?.closest?.("[data-spot]") as HTMLElement | null;
      if (!t) return;
      const r = t.getBoundingClientRect();
      t.style.setProperty("--mx", `${e.clientX - r.left}px`);
      t.style.setProperty("--my", `${e.clientY - r.top}px`);
    }
    document.addEventListener("pointermove", onMove, { passive: true });

    // Magnetic buttons
    const cleanups: Array<() => void> = [];
    if (fine && !reduce) {
      for (const el of q("[data-magnetic]")) {
        const move = (e: PointerEvent) => {
          const r = el.getBoundingClientRect();
          const mx = e.clientX - (r.left + r.width / 2);
          const my = e.clientY - (r.top + r.height / 2);
          el.style.transform = `translate3d(${mx * 0.22}px, ${my * 0.35}px, 0)`;
          el.style.setProperty("--ix", `${mx * 0.12}px`);
          el.style.setProperty("--iy", `${my * 0.18}px`);
        };
        const leave = () => {
          el.style.transform = "";
          el.style.setProperty("--ix", "0px");
          el.style.setProperty("--iy", "0px");
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerleave", leave);
        cleanups.push(() => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerleave", leave);
        });
      }
    }

    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
      document.removeEventListener("pointermove", onMove);
      cleanups.forEach((c) => c());
      html.style.scrollBehavior = prevBehavior;
    };
  }, [pathname]);

  return null;
}
