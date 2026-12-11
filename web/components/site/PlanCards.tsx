"use client";

import Link from "next/link";
import { useState } from "react";
import { v } from "@/components/home/Visuals";
import { plans } from "@/lib/site";

export function PlanCards({ headingLevel = "h3" }: { headingLevel?: "h2" | "h3" }) {
  const H = headingLevel;
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");
  const yearly = interval === "yearly";

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4 md:mb-10">
        <div
          role="radiogroup"
          aria-label="Billing interval"
          className="inline-flex items-center rounded-full bg-midnight/[0.06] p-1"
        >
          <button
            type="button"
            role="radio"
            aria-checked={!yearly}
            onClick={() => setInterval("monthly")}
            className={`rounded-full px-4 py-2 text-[14px] font-semibold transition-all ${
              !yearly ? "bg-midnight text-white shadow-sm" : "text-midnight/70 hover:text-midnight"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={yearly}
            onClick={() => setInterval("yearly")}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-semibold transition-all ${
              yearly ? "bg-midnight text-white shadow-sm" : "text-midnight/70 hover:text-midnight"
            }`}
          >
            <span>Yearly</span>
            <span className="rounded-full bg-lime px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-midnight">
              2 months free
            </span>
          </button>
        </div>
        <p className="text-[14px] font-medium text-slate">
          Every plan starts with a <strong className="text-midnight">30-day free trial</strong> · No
          card needed
        </p>
      </div>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-3">
        {plans.map((p, i) => {
          const price = yearly ? p.yearlyGhs : p.monthlyGhs;
          const periodLabel = yearly ? "/year" : "/month";
          return (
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
                  <div className="flex items-center justify-between gap-2">
                    <H
                      id={`plan-${p.id}-name`}
                      className={`label ${p.featured ? "text-lime" : "text-scan"}`}
                    >
                      {p.name}
                    </H>
                    <span
                      className={`rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold ${
                        p.featured ? "bg-white/10 text-lime" : "bg-scan/10 text-scan"
                      }`}
                    >
                      {p.onlineFee} online fee
                    </span>
                  </div>

                  <div className="mt-5 flex items-baseline gap-1.5">
                    <span className="font-heading text-[clamp(2.1rem,3.1vw,2.9rem)] font-extrabold leading-none tracking-[-0.04em]">
                      GH₵ {price.toLocaleString("en-US")}
                    </span>
                    <span
                      className={`text-[15px] font-medium ${
                        p.featured ? "text-white/65" : "text-slate"
                      }`}
                    >
                      {periodLabel}
                    </span>
                  </div>
                  <p
                    className={`mt-1.5 text-[13px] ${p.featured ? "text-white/65" : "text-slate"}`}
                  >
                    {yearly
                      ? `Equivalent to GH₵ ${Math.round(p.yearlyGhs / 12)}/mo · 2 months free`
                      : `Or GH₵ ${p.yearlyGhs.toLocaleString("en-US")}/year (2 months free)`}
                  </p>

                  <p className="mt-4 text-[16px] font-medium leading-[1.45]">{p.d}</p>

                  <ul className="mt-7 space-y-3">
                    {p.items.map((it) => (
                      <li key={it} className="flex items-start gap-3 text-[15px] md:text-[16px]">
                        <span
                          className={`mt-[7px] h-2.5 w-2.5 shrink-0 rounded-[4px] ${p.featured ? "bg-lime" : "bg-scan"}`}
                          aria-hidden="true"
                        />
                        <span className={p.featured ? "text-white/85" : "text-midnight/80"}>
                          {it}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-9">
                  <Link
                    href={`/signup?plan=${p.id}&interval=${interval}`}
                    className={`pill w-full ${p.featured ? "pill-lime" : "pill-dark"}`}
                    aria-label={`Start 30-day free trial on ${p.name}`}
                  >
                    Start 30-day free trial
                  </Link>
                  <p
                    className={`mt-2.5 text-center text-[12.5px] ${
                      p.featured ? "text-white/60" : "text-slate"
                    }`}
                  >
                    No card required
                  </p>
                </div>
              </article>
            </div>
          );
        })}
      </div>
    </div>
  );
}
