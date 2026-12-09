import { absoluteUrl, faqs, site, type QA } from "@/lib/site";

type Json = Record<string, unknown>;

/** Renders schema.org data. "<" is escaped so the JSON can't close the script tag. */
export function JsonLd({ data }: { data: Json | Json[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export const organizationLd = (): Json => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": absoluteUrl("/#organization"),
  name: site.name,
  url: site.url,
  logo: absoluteUrl("/brand/nibbl-mark-fullcolour-512w.png"),
  slogan: site.tagline,
});

export const websiteLd = (): Json => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": absoluteUrl("/#website"),
  name: site.name,
  url: site.url,
  inLanguage: site.locale,
  publisher: { "@id": absoluteUrl("/#organization") },
});

export const softwareLd = (): Json => ({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: site.name,
  url: site.url,
  description: site.description,
  applicationCategory: "BusinessApplication",
  applicationSubCategory: "Restaurant QR menu and ordering",
  operatingSystem: "Web",
  publisher: { "@id": absoluteUrl("/#organization") },
  featureList: [
    "QR menu with no app for guests",
    "Live order board for kitchen and floor",
    "Shared table orders and split bills",
    "Card and mobile money payments",
    "Next-visit coupons and receipts",
    "Customer list, campaigns and automated win-back",
  ],
});

export const faqLd = (items: QA[] = faqs): Json => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: items.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
});

export const breadcrumbLd = (trail: Array<[string, string]>): Json => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [["Home", "/"], ...trail].map(([name, path], i) => ({
    "@type": "ListItem",
    position: i + 1,
    name,
    item: absoluteUrl(path),
  })),
});
