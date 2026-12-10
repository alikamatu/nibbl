import Link from "next/link";
import { Logo } from "@/components/Logo";
import { HomeMotion } from "@/components/home/HomeMotion";
import { BoardSnippet, Mark, ReceiptChip, RippleGrid, Words, v } from "@/components/home/Visuals";
import { site } from "@/lib/site";
import "@/components/home/home.css";
import "@/components/auth/auth.css";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="nb-home auth min-h-[100svh] bg-paper text-midnight">
      <div className="auth-grid">
        <div className="auth-col">
          <header className="flex items-center justify-between gap-4">
            <Link href="/" aria-label={`${site.name} home`} className="rounded-full">
              <Logo className="h-7 w-auto md:h-8" />
            </Link>
            <Link href="/" className="nav-link inline-flex gap-2 text-[15px] font-medium">
              <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
                <path
                  d="M16 10H5m0 0 4.5-4.5M5 10l4.5 4.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Back to site
            </Link>
          </header>

          <main id="main" className="auth-main">
            {children}
          </main>

          <footer className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate">
            <p>
              © {new Date().getFullYear()} {site.name}
            </p>
            <nav aria-label="Legal and help" className="flex flex-wrap gap-x-5 gap-y-2">
              <Link href="/terms" className="hover:text-midnight">
                Terms
              </Link>
              <Link href="/privacy" className="hover:text-midnight">
                Privacy
              </Link>
              <Link href="/support" className="hover:text-midnight">
                Support
              </Link>
            </nav>
          </footer>
        </div>

        <aside className="auth-aside" aria-hidden="true">
          <div className="auth-aside-inner">
            <div className="flex items-center justify-between">
              <Mark className="h-10 w-10" dark />
              <span className="label text-white/60">{site.line}</span>
            </div>
            <p data-reveal="split" className="split auth-quote">
              <Words text="Every table," />
              <br />
              <Words text="a reason to" start={2} />
              <br />
              <Words text="come back." start={5} className="text-lime" />
            </p>
            <div className="relative mt-auto h-[300px]">
              <div className="absolute left-0 top-0">
                <div className="float-y" style={v({ "--fd": "-1s" })}>
                  <BoardSnippet />
                </div>
              </div>
              <div className="absolute bottom-0 right-0">
                <div className="float-y" style={v({ "--fd": "-3s" })}>
                  <ReceiptChip />
                </div>
              </div>
            </div>
            <div className="auth-ripple">
              <RippleGrid />
            </div>
          </div>
        </aside>
      </div>
      <HomeMotion />
    </div>
  );
}
