import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";

/** A calm single-column page for links guests open from a message: receipts, coupons, payments. */
export function PlainPage({
  children,
  width = 480,
  tone = "paper",
}: {
  children: ReactNode;
  width?: number;
  tone?: "paper" | "mist";
}) {
  return (
    <div className={`min-h-[100svh] ${tone === "mist" ? "bg-[#eef2f7]" : "bg-paper"}`}>
      <header className="mx-auto flex h-16 items-center px-5" style={{ maxWidth: width + 40 }}>
        <Link href="/" aria-label="Nibbl home" className="rounded-lg">
          <Logo className="h-7 w-auto" />
        </Link>
      </header>
      <main
        id="main"
        className="u-enter mx-auto px-5 pb-[calc(48px+var(--safe-b))] pt-4 sm:pt-10"
        style={{ maxWidth: width + 40 }}
      >
        {children}
      </main>
    </div>
  );
}
