import type { Metadata } from "next";
import { pageMeta } from "@/lib/metadata";
import { Words, v } from "@/components/home/Visuals";
import { JsonLd, breadcrumbLd, faqLd } from "@/components/seo/JsonLd";
import { Faq } from "@/components/site/Faq";
import { PageHero } from "@/components/site/PageHero";
import { PlanCards } from "@/components/site/PlanCards";
import { comparison, faqs, plans, site } from "@/lib/site";

const description =
  "Compare Nibbl's Starter, Growth and Pro plans: QR menu and ordering, payments and receipts on every plan, plus campaigns, loyalty, win-back, analytics and multi-branch as you grow.";

export const metadata: Metadata = pageMeta({
  title: "Pricing and plans",
  shareTitle: `${site.name} pricing and plans`,
  description,
  path: "/pricing",
});

const pricingFaqs = faqs.filter((f) =>
  [
    "How do guests pay?",
    "Which currencies does Nibbl support?",
    "Can I run more than one branch?",
    "Who on my team can use Nibbl?",
    "Do guests need to download an app or make an account?",
  ].includes(f.q)
);

function Yes() {
  return (
    <span className="yes">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
        <path
          d="m3.5 8.5 3 3 6-7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="sr-only">Included</span>
    </span>
  );
}

export default function PricingPage() {
  return (
    <>
      <JsonLd data={[breadcrumbLd([["Pricing", "/pricing"]]), faqLd(pricingFaqs)]} />

      <PageHero
        label="Pricing"
        title={["Plans that grow", "with your tables."]}
        lead="Every plan includes a 30-day free trial with no card needed, QR ordering, Paystack payments, fee-free tips, and digital receipts. Pay monthly, or save two months with yearly billing."
      />

      <section className="mx-auto max-w-[1320px] px-5 md:px-10" aria-label="Plans">
        <PlanCards headingLevel="h2" />
      </section>

      <section
        className="mx-auto max-w-[1320px] px-5 pt-28 md:px-10 md:pt-44"
        aria-labelledby="compare-title"
      >
        <p data-reveal className="label text-scan">
          Compare
        </p>
        <h2
          id="compare-title"
          aria-label="Every feature, side by side."
          data-reveal="split"
          className="split section-title mt-6"
        >
          <Words text="Every feature," />
          <br />
          <Words text="side by side." start={2} />
        </h2>
        <div
          data-reveal="scale"
          className="compare-wrap mt-12 md:mt-20"
          style={v({ "--d": "100ms" })}
          tabIndex={0}
          role="region"
          aria-label="Plan comparison table, scrolls sideways on small screens"
        >
          <table className="compare">
            <caption className="sr-only">Features included in each Nibbl plan</caption>
            <thead>
              <tr>
                <th scope="col" className="text-left">
                  <span className="sr-only">Feature</span>
                </th>
                {plans.map((p) => (
                  <th key={p.id} scope="col" className={p.featured ? "pro-col" : ""}>
                    <span className={`label ${p.featured ? "text-midnight" : "text-scan"}`}>
                      {p.name}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {comparison.map(([label, ...on]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {on.map((cell, i) => (
                    <td key={i} className={plans[i].featured ? "pro-col" : ""}>
                      {typeof cell === "string" ? (
                        <span className="font-mono text-[13.5px] font-semibold text-midnight">
                          {cell}
                        </span>
                      ) : cell ? (
                        <Yes />
                      ) : (
                        <span className="text-slate/50" aria-label="Not included">
                          –
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section
        className="mx-auto max-w-[1320px] px-5 py-28 md:px-10 md:py-48"
        aria-labelledby="pricing-faq-title"
      >
        <div className="grid gap-10 lg:grid-cols-[.8fr_1.2fr] lg:gap-20">
          <div className="lg:sticky lg:top-32 lg:self-start">
            <p data-reveal className="label text-scan">
              Questions
            </p>
            <h2 id="pricing-faq-title" data-reveal="split" className="split section-title mt-6">
              <Words text="Before you start." />
            </h2>
          </div>
          <Faq items={pricingFaqs} />
        </div>
      </section>
    </>
  );
}
