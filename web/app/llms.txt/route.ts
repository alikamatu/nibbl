import { absoluteUrl, faqs, features, plans, site } from "@/lib/site";

// A plain-text summary for AI assistants and answer engines (llmstxt.org), built from the same facts as the site.
export const dynamic = "force-static";

export function GET() {
  const body = [
    `# ${site.name}`,
    "",
    `> ${site.description}`,
    "",
    "## Pages",
    `- [Home](${absoluteUrl("/")}): what Nibbl does, how it works, features and plans`,
    `- [Pricing](${absoluteUrl("/pricing")}): Starter, Growth and Pro compared feature by feature`,
    `- [About](${absoluteUrl("/about")}): principles and how the product is built`,
    `- [Live demo table](${absoluteUrl(site.demoTable)}): the guest menu at a sample restaurant`,
    `- [Create an account](${absoluteUrl("/signup")})`,
    "",
    "## Features",
    ...features.map((f) => `- ${f.t}: ${f.d}`),
    "",
    "## Plans",
    ...plans.map((p) => `- ${p.name}: ${p.d} Includes ${p.items.join(", ").toLowerCase()}.`),
    "",
    "## Questions",
    ...faqs.flatMap((f) => [`### ${f.q}`, f.a, ""]),
  ].join("\n");
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
