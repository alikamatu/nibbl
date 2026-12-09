import type { Metadata } from "next";
import { pageMeta } from "@/lib/metadata";
import Link from "next/link";
import { Arrow, Mark, Words, v } from "@/components/home/Visuals";
import { JsonLd, breadcrumbLd } from "@/components/seo/JsonLd";
import { PageHero } from "@/components/site/PageHero";
import { ScrollStatement } from "@/components/site/ScrollStatement";
import { absoluteUrl, site } from "@/lib/site";

const description =
  "Nibbl builds QR ordering for restaurants that care about the second visit: no app for guests, one live board for the team, and a customer relationship that grows with every order.";

export const metadata: Metadata = pageMeta({
  title: "About",
  shareTitle: `About ${site.name}`,
  description,
  path: "/about",
});

const principles = [
  {
    t: "Guests never need a password.",
    d: "Scan and the menu opens. Ordering, paying and calling a waiter all work without an app or an account.",
  },
  {
    t: "The relationship, not just the menu.",
    d: "Every paid visit adds to a customer list with the usual order, receipts and coupons, so the next visit starts warmer.",
  },
  {
    t: "Built for the floor.",
    d: "Owners, managers, waiters and the kitchen each see what they need, on one live board that updates as orders move.",
  },
  {
    t: "Respect the inbox.",
    d: "Messages are few and useful: a thank-you, a reminder, a gentle note. Every campaign carries an unsubscribe link.",
  },
];

const built = [
  [
    "Live by default",
    "Orders, shared carts and waiter calls reach the kitchen and floor the moment they happen.",
  ],
  [
    "Payments applied once",
    "Cards and mobile money run through Paystack. Every webhook is signature-checked, and a repeat delivery never creates a second receipt.",
  ],
  [
    "Receipts that verify",
    "Each receipt has its own number, a PDF and a public page that confirms it is genuine.",
  ],
  [
    "Money handled exactly",
    "Amounts are stored in minor units in each restaurant's own currency, and totals round half-up without compounding.",
  ],
  [
    "One restaurant, one boundary",
    "Every staff request is scoped to its restaurant, and each role only sees the work it does.",
  ],
];

export default function AboutPage() {
  return (
    <>
      <JsonLd
        data={[
          breadcrumbLd([["About", "/about"]]),
          {
            "@context": "https://schema.org",
            "@type": "AboutPage",
            name: `About ${site.name}`,
            url: absoluteUrl("/about"),
            description,
          },
        ]}
      />

      <PageHero
        label="About Nibbl"
        title={["We build for", "the second visit."]}
        lead="QR menus made ordering faster, but most of them still let every guest leave as a stranger. Nibbl is built on a different idea: the table is the best place to start a relationship."
      />

      {/* Statement */}
      <section
        className="mx-auto max-w-[1320px] px-5 py-20 md:px-10 md:py-36"
        aria-label="What we believe"
      >
        <ScrollStatement
          segments={[
            ["A restaurant doesn't grow on first visits. It grows on"],
            ["the guests who come back,", "hl"],
            ["bring a friend and ask for"],
            ["the usual.", "blue"],
          ]}
        />
      </section>

      {/* Principles */}
      <section className="mx-auto max-w-[1320px] px-5 md:px-10" aria-labelledby="principles-title">
        <p data-reveal className="label text-scan">
          Principles
        </p>
        <h2 id="principles-title" data-reveal="split" className="split section-title mt-6">
          <Words text="What we hold to." />
        </h2>
        <div className="mt-12 grid gap-4 md:mt-20 md:grid-cols-2 md:gap-5">
          {principles.map((p, i) => (
            <div key={p.t} data-reveal="scale" style={v({ "--d": `${(i % 2) * 100}ms` })}>
              <article data-spot className="tile !min-h-[300px] md:!min-h-[340px]">
                <span className="step-num" aria-hidden="true">
                  0{i + 1}
                </span>
                <div>
                  <h3 className="text-[clamp(1.75rem,3vw,2.75rem)] font-bold leading-[1.02] tracking-[-0.045em]">
                    {p.t}
                  </h3>
                  <p className="mt-4 max-w-md text-base leading-[1.6] text-slate md:text-lg">
                    {p.d}
                  </p>
                </div>
              </article>
            </div>
          ))}
        </div>
      </section>

      {/* How it's built */}
      <section className="px-3 pt-28 md:px-6 md:pt-48" aria-labelledby="built-title">
        <div data-reveal="scale" className="built mx-auto max-w-[1480px]">
          <div className="grid gap-12 lg:grid-cols-[.85fr_1.15fr] lg:gap-20">
            <div className="lg:sticky lg:top-32 lg:self-start">
              <Mark className="h-12 w-12" dark />
              <p className="label mt-10 text-lime">How it&apos;s built</p>
              <h2
                id="built-title"
                aria-label="Quiet, careful, exact."
                data-reveal="split"
                className="split section-title mt-6 text-white"
              >
                <Words text="Quiet," />
                <br />
                <Words text="careful," start={1} />
                <br />
                <Words text="exact." start={2} className="text-lime" />
              </h2>
              <p className="mt-8 max-w-md text-lg leading-[1.6] text-white/75">
                The parts guests never see are the parts that decide whether a restaurant can trust
                its tools on a full Friday night.
              </p>
            </div>
            <dl className="built-list">
              {built.map(([t, d], i) => (
                <div key={t} data-reveal style={v({ "--d": `${i * 80}ms` })}>
                  <dt>
                    <span className="font-mono text-sm text-lime" aria-hidden="true">
                      0{i + 1}
                    </span>
                    {t}
                  </dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      {/* Next steps */}
      <section
        className="mx-auto max-w-[1320px] px-5 py-28 md:px-10 md:py-48"
        aria-labelledby="next-title"
      >
        <h2 id="next-title" className="sr-only">
          Where to next
        </h2>
        <div className="grid gap-4 md:grid-cols-2 md:gap-5">
          {[
            {
              href: site.demoTable,
              k: "Live demo",
              t: "Sit at table 12.",
              d: "Open the Olive & Oak menu the way a guest would.",
              dark: false,
            },
            {
              href: "/pricing",
              k: "Pricing",
              t: "Compare the plans.",
              d: "Starter, Growth and Pro, feature by feature.",
              dark: true,
            },
          ].map((c, i) => (
            <Link
              key={c.href}
              href={c.href}
              data-reveal="scale"
              style={v({ "--d": `${i * 100}ms` })}
              className={`next-card ${c.dark ? "next-dark" : ""}`}
            >
              <span className={`label ${c.dark ? "text-lime" : "text-scan"}`}>{c.k}</span>
              <span className="mt-auto block">
                <span className="block font-heading text-[clamp(2rem,4vw,3.5rem)] font-bold leading-none tracking-[-0.05em]">
                  {c.t}
                </span>
                <span className={`mt-4 block text-lg ${c.dark ? "text-white/75" : "text-slate"}`}>
                  {c.d}
                </span>
              </span>
              <span className="next-arrow" aria-hidden="true">
                <Arrow className="h-5 w-5" />
              </span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
