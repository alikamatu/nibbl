import Link from "next/link";
import { Logo } from "@/components/Logo";
import { Arrow, Words, v } from "@/components/home/Visuals";
import { features, site } from "@/lib/site";

const columns: Array<{ title: string; links: Array<[string, string]> }> = [
  {
    title: "Product",
    links: [
      ...features.slice(0, 4).map((f) => [f.t, `/#${f.id}`] as [string, string]),
      ["Pricing", "/pricing"],
      ["Live demo", site.demoTable],
    ],
  },
  {
    title: "Company",
    links: [
      ["About", "/about"],
      ["How it works", "/#how"],
      ["Questions", "/#faq"],
      ["Support", "/support"],
      ["Terms", "/terms"],
      ["Privacy", "/privacy"],
    ],
  },
  {
    title: "Account",
    links: [
      ["Get started", "/signup"],
      ["Sign in", "/login"],
      ["Reset password", "/forgot-password"],
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="footer" aria-labelledby="footer-cta">
      <div className="mx-auto max-w-[1320px] px-5 pt-24 md:px-10 md:pt-40">
        <p data-reveal className="label text-lime">
          {site.line}
        </p>
        <h2
          id="footer-cta"
          aria-label="Get your tables on Nibbl."
          data-reveal="split"
          className="split section-title mt-6 text-white"
        >
          <Words text="Get your tables" />
          <br />
          <Words text="on Nibbl." start={3} />
        </h2>
        <div
          data-reveal
          className="mt-10 flex flex-col gap-3 xs:flex-row md:mt-12"
          style={v({ "--d": "300ms" })}
        >
          <Link href="/signup" data-magnetic className="pill pill-lime pill-lg">
            <span className="pill-in">Get started</span>
            <span className="pill-arrow">
              <Arrow />
            </span>
          </Link>
          <Link href={site.demoTable} data-magnetic className="pill pill-ghost-dark pill-lg">
            <span className="pill-in">See a table</span>
          </Link>
        </div>

        <div className="mt-20 grid gap-12 border-t border-white/10 pt-12 md:mt-28 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div>
            <Logo variant="dark" className="h-8 w-auto" />
            <p className="mt-5 max-w-xs text-[15px] leading-6 text-white/70">
              {site.tagline} QR ordering, payments and a customer relationship in one product.
            </p>
          </div>
          {columns.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <p className="label text-white/50">{c.title}</p>
              <ul className="mt-5 space-y-1">
                {c.links.map(([label, href]) => (
                  <li key={label}>
                    <Link href={href} className="footer-link">
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-14 flex flex-col gap-3 text-sm text-white/50 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {site.name}. All rights reserved.
          </p>
          <p className="font-mono">{site.url.replace(/^https?:\/\//, "")}</p>
        </div>
      </div>
      <p data-reveal="split" className="split wordmark" aria-hidden="true">
        {"nibbl".split("").map((c, i) => (
          <span key={i} className="w">
            <span style={v({ "--i": i })}>{c}</span>
          </span>
        ))}
        <span className="w">
          <span className="dot-lime" style={v({ "--i": 5 })}>
            .
          </span>
        </span>
      </p>
    </footer>
  );
}
