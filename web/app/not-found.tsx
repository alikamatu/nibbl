import type { Metadata } from "next";
import Link from "next/link";
import { Arrow, Mark } from "@/components/home/Visuals";
import { SiteNav } from "@/components/site/SiteNav";
import "@/components/home/home.css";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <div className="nb-home min-h-[100svh] bg-paper text-midnight">
      <SiteNav />
      <main
        id="main"
        className="relative flex min-h-[100svh] flex-col items-center justify-center overflow-hidden px-5 py-32 text-center"
      >
        <div className="blobs" aria-hidden="true">
          <span className="blob b1" />
          <span className="blob b2" />
        </div>
        <Mark className="animate-spin-slow relative h-16 w-16" />
        <p className="relative mt-10 font-heading text-[clamp(6rem,22vw,16rem)] font-bold leading-[0.8] tracking-[-0.08em]">
          404
        </p>
        <h1 className="relative mt-8 font-heading text-[clamp(1.75rem,4vw,3rem)] font-bold tracking-[-0.04em]">
          This table isn&apos;t on the menu.
        </h1>
        <p className="relative mt-4 max-w-md text-lg text-slate">
          The page may have moved, or the link may be mistyped. If you scanned a table card, scan it
          again.
        </p>
        <div className="relative mt-10 flex w-full flex-col gap-3 xs:w-auto xs:flex-row">
          <Link href="/" className="pill pill-blue pill-lg">
            <span className="pill-in">Back to home</span>
            <span className="pill-arrow">
              <Arrow />
            </span>
          </Link>
          <Link href="/#faq" className="pill pill-light pill-lg">
            Questions
          </Link>
        </div>
      </main>
    </div>
  );
}
