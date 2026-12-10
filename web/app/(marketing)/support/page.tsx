import type { Metadata } from "next";
import Link from "next/link";
import { Arrow } from "@/components/home/Visuals";
import { SupportForm } from "@/components/support/SupportForm";
import "@/components/site/legal.css";
import { pageMeta } from "@/lib/metadata";

export const metadata: Metadata = pageMeta({
  title: "Support",
  description:
    "Get help with your Nibbl account, setup or billing. We reply by email, usually within one working day.",
  path: "/support",
});

const quick: Array<[string, string, string]> = [
  ["Forgot your password?", "Get a reset link by email.", "/forgot-password"],
  [
    "Didn't get the confirmation email?",
    "Sign in to send a new link or fix the address.",
    "/verify-email",
  ],
  ["Common questions", "Ordering, payments, staff and plans.", "/#faq"],
  ["Plans and pricing", "What each plan includes.", "/pricing"],
];

export default function SupportPage() {
  return (
    <section className="px-5 pb-24 pt-32 md:px-10 md:pt-44" aria-labelledby="support-title">
      <div className="mx-auto max-w-[1100px]">
        <p className="chip">
          <span className="chip-dot" aria-hidden="true" />
          Support
        </p>
        <h1 id="support-title" className="legal-title mt-6">
          How can we help?
        </h1>
        <p className="legal-intro">
          Real people read every message. We reply by email, usually within one working day.
        </p>

        <div className="support-grid">
          <SupportForm />
          <aside aria-labelledby="quick-title" className="support-card">
            <h2 id="quick-title" className="label text-scan">
              Quick answers
            </h2>
            <ul className="support-list mt-2">
              {quick.map(([t, d, href]) => (
                <li key={href}>
                  <Link href={href}>
                    <span>
                      {t}
                      <small>{d}</small>
                    </span>
                    <Arrow />
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </div>
    </section>
  );
}
