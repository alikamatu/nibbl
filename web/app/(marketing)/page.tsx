import type { Metadata } from "next";
import { pageMeta } from "@/lib/metadata";
import Link from "next/link";
import { ModuleField } from "@/components/home/ModuleField";
import {
  Arrow,
  BoardSnippet,
  ComeBackVisual,
  KanbanVisual,
  Mark,
  OrderVisual,
  PhoneMock,
  PrivateVisual,
  QuietVisual,
  ReceiptChip,
  RippleGrid,
  ScanVisual,
  SharedVisual,
  UsualVisual,
  WaiterChip,
  WinBackVisual,
  Words,
  v,
} from "@/components/home/Visuals";
import { JsonLd, faqLd, organizationLd, softwareLd, websiteLd } from "@/components/seo/JsonLd";
import { Faq } from "@/components/site/Faq";
import { PlanCards } from "@/components/site/PlanCards";
import { ScrollStatement } from "@/components/site/ScrollStatement";
import { features, site } from "@/lib/site";

export const metadata: Metadata = pageMeta({
  title: `${site.name}: QR menu and ordering that brings guests back`,
  absoluteTitle: true,
  shareTitle: `${site.name}: ${site.tagline}`,
  description: site.description,
  path: "/",
});

const steps = [
  {
    k: "01",
    t: "Scan",
    d: "A guest points their camera at the table card. The menu opens. No app, no account.",
    theme: "light",
    visual: <ScanVisual />,
  },
  {
    k: "02",
    t: "Order",
    d: "They add dishes, pay now or pay later, or call a waiter for water, the bill or help.",
    theme: "blue",
    visual: <OrderVisual />,
  },
  {
    k: "03",
    t: "Come back",
    d: "A next-visit coupon, a receipt, and a welcome that remembers the usual.",
    theme: "dark",
    visual: <ComeBackVisual />,
  },
];

const featureLayout: Record<string, { span: string; visual: JSX.Element; wide?: boolean }> = {
  "live-orders": { span: "md:col-span-2", visual: <KanbanVisual /> },
  "shared-table": { span: "", visual: <SharedVisual /> },
  "the-usual": { span: "", visual: <UsualVisual /> },
  "quiet-hours": { span: "", visual: <QuietVisual /> },
  "private-word": { span: "", visual: <PrivateVisual /> },
  "win-back": { span: "md:col-span-2 lg:col-span-3", visual: <WinBackVisual />, wide: true },
};

function Marquee() {
  const group = (
    <div className="flex shrink-0 items-center" aria-hidden="true">
      {[0, 1, 2].map((k) => (
        <div key={k} className="flex items-center">
          <span className="mq-word">Scan.</span>
          <span className="mq-word mq-outline">Order.</span>
          <span className="mq-word mq-pill">Nibbl.</span>
          <Mark className="animate-spin-slow mx-[3vw] h-[6vw] min-h-10 w-[6vw] min-w-10" />
        </div>
      ))}
    </div>
  );
  return (
    <section className="overflow-hidden py-14 md:py-24" aria-label={site.line}>
      <div data-marquee="0.7" className="w-full">
        <div className="flex w-max will-change-transform">
          {group}
          {group}
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <>
      <JsonLd data={[organizationLd(), websiteLd(), softwareLd(), faqLd()]} />

      {/* Hero */}
      <section
        className="relative flex min-h-[100svh] flex-col items-center justify-center overflow-hidden px-5 pb-28 pt-32 text-center md:pt-36"
        aria-labelledby="hero-title"
      >
        <div className="blobs" aria-hidden="true">
          <span className="blob b1" />
          <span className="blob b2" />
          <span className="blob b3" />
        </div>
        <ModuleField className="hero-field" />

        <div className="relative z-10 flex flex-col items-center">
          <p data-reveal className="chip" style={v({ "--d": "60ms" })}>
            <span className="chip-dot" aria-hidden="true" />
            {site.line}
          </p>
          <h1
            id="hero-title"
            aria-label="The menu that brings them back."
            data-reveal="split"
            className="split hero-title mt-8"
          >
            <Words text="The menu that" />
            <br />
            <Words text="brings them" start={3} /> <Words text="back." start={5} className="grad" />
          </h1>
          <p
            data-reveal
            className="mt-8 max-w-[40rem] text-[clamp(1.1rem,1.55vw,1.5rem)] leading-[1.55] text-slate md:mt-10"
            style={v({ "--d": "650ms" })}
          >
            Guests scan, order, pay or call a waiter. No app, no account. Every visit builds a
            customer relationship you can follow up on.
          </p>
          <div
            data-reveal
            className="mt-10 flex w-full flex-col items-stretch gap-3 xs:w-auto xs:flex-row xs:items-center xs:justify-center md:mt-12"
            style={v({ "--d": "800ms" })}
          >
            <Link href="/signup" data-magnetic className="pill pill-blue pill-lg">
              <span className="pill-in">Get your tables on Nibbl</span>
              <span className="pill-arrow">
                <Arrow />
              </span>
            </Link>
            <Link href={site.demoTable} data-magnetic className="pill pill-light pill-lg">
              <span className="pill-in">See a live table</span>
            </Link>
          </div>
        </div>

        <a href="#showcase" className="scroll-cue" aria-label="Scroll to the product">
          <span />
        </a>
      </section>

      {/* Showcase */}
      <section
        id="showcase"
        className="px-3 md:px-6"
        aria-label="Nibbl on a guest's phone and the restaurant's screens"
      >
        <div data-progress="enter" className="showcase mx-auto max-w-[1480px]">
          <div className="showcase-glow" aria-hidden="true" />
          <img
            src="/brand/qr-module-pattern-dark.svg"
            alt=""
            aria-hidden="true"
            className="showcase-pattern"
            loading="lazy"
            decoding="async"
          />
          <div className="relative grid min-h-[min(100vh,960px)] place-items-center px-4 py-16 md:py-28">
            <div data-parallax="0.05" className="relative z-10">
              <PhoneMock />
            </div>
            <div data-parallax="-0.14" className="absolute left-[4%] top-[14%] hidden xl:block">
              <div className="float-y" style={v({ "--fd": "0s" })}>
                <BoardSnippet />
              </div>
            </div>
            <div data-parallax="0.16" className="absolute bottom-[14%] left-[6%] hidden lg:block">
              <div className="float-y" style={v({ "--fd": "-2s" })}>
                <ReceiptChip />
              </div>
            </div>
            <div data-parallax="-0.1" className="absolute right-[4%] top-[18%] hidden lg:block">
              <div className="float-y" style={v({ "--fd": "-1s" })}>
                <WaiterChip />
              </div>
            </div>
            <div data-parallax="0.2" className="absolute bottom-[18%] right-[6%] hidden xl:block">
              <div className="float-y" style={v({ "--fd": "-3s" })}>
                <div className="ticket w-[230px] rotate-[5deg]">
                  <p className="font-mono text-[10px] font-bold tracking-[0.14em]">NEXT VISIT</p>
                  <p className="mt-1.5 font-heading text-[22px] font-extrabold leading-[1.05] tracking-[-0.04em]">
                    15% off, Ama.
                  </p>
                  <p className="mt-3 font-mono text-[11px]">AMA-7K4Q</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <Marquee />

      {/* Statement */}
      <section
        className="mx-auto max-w-[1320px] px-5 pb-28 pt-6 md:px-10 md:pb-48"
        aria-labelledby="why-title"
      >
        <p id="why-title" data-reveal className="label text-scan">
          Why Nibbl
        </p>
        <div className="mt-8 md:mt-12">
          <ScrollStatement
            segments={[
              ["Most QR-menu tools only digitise the menu."],
              ["Nibbl", "blue"],
              ["digitises"],
              ["the relationship", "hl"],
              ["with the customer, and gives restaurants a reason to see the same faces again."],
            ]}
          />
        </div>
      </section>

      {/* How it works */}
      <section
        id="how"
        className="mx-auto max-w-[1480px] scroll-mt-24 px-3 md:px-6"
        aria-labelledby="how-title"
      >
        <div className="mx-auto grid max-w-[1320px] items-end gap-6 px-2 md:gap-8 md:px-4 lg:grid-cols-[1.4fr_.6fr]">
          <div>
            <p data-reveal className="label text-scan">
              How it works
            </p>
            <h2
              id="how-title"
              aria-label="Three moments at the table."
              data-reveal="split"
              className="split section-title mt-6"
            >
              <Words text="Three moments" />
              <br />
              <Words text="at the table." start={2} />
            </h2>
          </div>
          <p
            data-reveal
            className="max-w-md text-lg leading-[1.6] text-slate md:text-xl lg:justify-self-end"
            style={v({ "--d": "200ms" })}
          >
            From the first scan to the next visit, every step is part of one relationship.
          </p>
        </div>

        <ol data-stack className="mt-12 md:mt-24" aria-label="How Nibbl works">
          {steps.map((s, i) => (
            <li
              key={s.k}
              data-stack-card
              className="stack-card"
              style={v({ "--top": `${88 + i * 26}px` })}
            >
              <div className={`stack-inner theme-${s.theme}`}>
                <div className="flex flex-col justify-between gap-8 md:gap-10">
                  <span className="step-num" aria-hidden="true">
                    {s.k}
                  </span>
                  <div>
                    <h3 className="step-title">{s.t}</h3>
                    <p className="mt-5 max-w-lg text-[clamp(1.1rem,1.6vw,1.6rem)] leading-[1.5] opacity-80 md:mt-6">
                      {s.d}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-center py-6" aria-hidden="true">
                  {s.visual}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Features */}
      <section
        id="features"
        className="mx-auto max-w-[1320px] scroll-mt-24 px-5 pt-28 md:px-10 md:pt-48"
        aria-labelledby="features-title"
      >
        <p data-reveal className="label text-scan">
          Features
        </p>
        <h2
          id="features-title"
          data-reveal="split"
          className="split section-title mt-6 max-w-[16ch]"
        >
          <Words text="What the table and the team get." />
        </h2>

        <div className="mt-12 grid gap-4 md:mt-24 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
          {features.map((f, i) => {
            const l = featureLayout[f.id];
            return (
              <div
                key={f.id}
                id={f.id}
                data-reveal="scale"
                className={`min-w-0 scroll-mt-28 ${l.span}`}
                style={v({ "--d": `${(i % 3) * 90}ms` })}
              >
                <article
                  data-spot
                  className={`tile ${l.wide ? "tile-wide" : ""}`}
                  aria-labelledby={`${f.id}-title`}
                >
                  <div className="tile-visual" aria-hidden="true">
                    {l.visual}
                  </div>
                  <div className={l.wide ? "lg:max-w-sm" : ""}>
                    <h3
                      id={`${f.id}-title`}
                      className="text-[clamp(1.6rem,2.4vw,2.4rem)] font-bold leading-[1.05] tracking-[-0.04em]"
                    >
                      {f.t}
                    </h3>
                    <p className="mt-3 text-base leading-[1.55] text-slate md:text-lg">{f.d}</p>
                  </div>
                </article>
              </div>
            );
          })}
        </div>
      </section>

      {/* For the restaurant */}
      <section className="px-3 pt-28 md:px-6 md:pt-48" aria-labelledby="restaurant-title">
        <div data-reveal="scale" className="restaurant mx-auto max-w-[1480px]">
          <div className="grid items-center gap-12 lg:grid-cols-[1.25fr_.75fr] lg:gap-14">
            <div>
              <p className="label text-white/80">For the restaurant</p>
              <h2
                id="restaurant-title"
                data-reveal="split"
                className="split section-title mt-6 text-white"
              >
                <Words text="Faster service at the table." />{" "}
                <Words text="More regulars through the door." start={5} className="text-lime" />
              </h2>
              <p className="mt-8 max-w-xl text-lg leading-[1.6] text-white/85 md:text-xl">
                Guests scan, order, pay or call a waiter, and every visit builds a customer
                relationship you can follow up on.
              </p>
              <Link
                href="/signup"
                data-magnetic
                className="pill pill-lime pill-lg mt-10 w-full xs:w-auto"
              >
                <span className="pill-in">Get your tables on Nibbl</span>
                <span className="pill-arrow">
                  <Arrow />
                </span>
              </Link>
            </div>
            <RippleGrid />
          </div>
        </div>
      </section>

      {/* Plans */}
      <section
        id="plans"
        className="mx-auto max-w-[1320px] scroll-mt-24 px-5 pt-28 md:px-10 md:pt-48"
        aria-labelledby="plans-title"
      >
        <div className="grid items-end gap-6 md:gap-8 lg:grid-cols-[1.3fr_.7fr]">
          <div>
            <p data-reveal className="label text-scan">
              Plans
            </p>
            <h2
              id="plans-title"
              aria-label="One product. Three ways in."
              data-reveal="split"
              className="split section-title mt-6"
            >
              <Words text="One product." />
              <br />
              <Words text="Three ways in." start={2} />
            </h2>
          </div>
          <div data-reveal className="lg:justify-self-end" style={v({ "--d": "200ms" })}>
            <p className="max-w-md text-lg leading-[1.6] text-slate md:text-xl">
              Start with the menu and the tables. Add the relationship when you are ready.
            </p>
            <Link href="/pricing" className="text-link mt-4">
              Compare every feature <Arrow />
            </Link>
          </div>
        </div>
        <div className="mt-12 md:mt-24">
          <PlanCards />
        </div>
      </section>

      {/* FAQ */}
      <section
        id="faq"
        className="mx-auto max-w-[1320px] scroll-mt-24 px-5 py-28 md:px-10 md:py-48"
        aria-labelledby="faq-title"
      >
        <div className="grid gap-10 lg:grid-cols-[.8fr_1.2fr] lg:gap-20">
          <div className="lg:sticky lg:top-32 lg:self-start">
            <p data-reveal className="label text-scan">
              Questions
            </p>
            <h2 id="faq-title" data-reveal="split" className="split section-title mt-6">
              <Words text="Good to know." />
            </h2>
            <p
              data-reveal
              className="mt-6 max-w-sm text-lg leading-[1.6] text-slate"
              style={v({ "--d": "200ms" })}
            >
              The short answers restaurant owners ask for first.
            </p>
          </div>
          <Faq />
        </div>
      </section>
    </>
  );
}
