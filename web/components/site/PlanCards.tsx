import Link from "next/link";
import { plans } from "@/lib/site";
import { v } from "@/components/home/Visuals";

export function PlanCards({ headingLevel = "h3" }: { headingLevel?: "h2" | "h3" }) {
  const H = headingLevel;
  return (
    <div className="grid gap-4 md:gap-5 lg:grid-cols-3">
      {plans.map((p, i) => (
        <div
          key={p.id}
          id={`plan-${p.id}`}
          data-reveal="scale"
          style={v({ "--d": `${i * 110}ms` })}
        >
          <article
            data-spot
            className={`plan ${p.featured ? "plan-featured" : ""}`}
            aria-labelledby={`plan-${p.id}-name`}
          >
            <div>
              <H
                id={`plan-${p.id}-name`}
                className={`label ${p.featured ? "text-lime" : "text-scan"}`}
              >
                {p.name}
              </H>
              <p className="mt-5 font-heading text-[clamp(1.6rem,2.3vw,2.25rem)] font-bold leading-[1.1] tracking-[-0.04em]">
                {p.d}
              </p>
              <ul className="mt-8 space-y-3.5">
                {p.items.map((it) => (
                  <li key={it} className="flex items-start gap-3 text-[16px] md:text-[17px]">
                    <span
                      className={`mt-[7px] h-2.5 w-2.5 shrink-0 rounded-[4px] ${p.featured ? "bg-lime" : "bg-scan"}`}
                      aria-hidden="true"
                    />
                    <span className={p.featured ? "text-white/85" : "text-midnight/80"}>{it}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Link
              href="/signup"
              className={`pill mt-10 w-full ${p.featured ? "pill-lime" : "pill-dark"}`}
              aria-label={`Get started with ${p.name}`}
            >
              Get started
            </Link>
          </article>
        </div>
      ))}
    </div>
  );
}
