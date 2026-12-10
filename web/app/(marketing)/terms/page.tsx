import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/site/LegalPage";
import { TERMS_UPDATED } from "@/lib/legal";
import { pageMeta } from "@/lib/metadata";

export const metadata: Metadata = pageMeta({
  title: "Terms of Service",
  description: "The agreement between Nibbl and the restaurants that use it.",
  path: "/terms",
});

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "This agreement",
    body: (
      <>
        <p>
          These terms are an agreement between Nibbl (&ldquo;we&rdquo;) and the business that
          creates a Nibbl account (&ldquo;you&rdquo;). The person who creates the account confirms
          they can accept these terms for that business.
        </p>
        <p>
          Guests who scan a Nibbl QR code to view a menu, order or pay are using your
          restaurant&apos;s service. They don&apos;t need an account, and these terms don&apos;t
          bind them.
        </p>
      </>
    ),
  },
  {
    id: "account",
    title: "Your account",
    body: (
      <ul>
        <li>
          Give accurate details and keep your email address current. We use it for security notices.
        </li>
        <li>
          Keep passwords private. Each team member should have their own staff login. You&apos;re
          responsible for what happens under your account.
        </li>
        <li>
          Tell us at once at <Link href="/support">support</Link> if you think someone else has
          access.
        </li>
        <li>You must be at least 18 to create an account.</li>
      </ul>
    ),
  },
  {
    id: "use",
    title: "Acceptable use",
    body: (
      <>
        <p>Don&apos;t use Nibbl to:</p>
        <ul>
          <li>
            sell anything illegal where you operate, or list items you aren&apos;t allowed to sell;
          </li>
          <li>send messages to guests who haven&apos;t agreed to hear from you;</li>
          <li>
            upload content you don&apos;t have the rights to, or that is unlawful or misleading;
          </li>
          <li>probe, overload or try to get around the security of the service;</li>
          <li>resell or copy the service without our written agreement.</li>
        </ul>
        <p>We may suspend accounts that break these rules, and will tell you why when we can.</p>
      </>
    ),
  },
  {
    id: "content",
    title: "Your menu and data",
    body: (
      <>
        <p>
          You own your menus, photos, branding and the customer and order records your restaurant
          builds. You give us permission to host, process and display them only to run the service
          for you.
        </p>
        <p>
          For guest personal data, you&apos;re the controller and we process it on your behalf, as
          described in our <Link href="/privacy">Privacy Policy</Link>. You&apos;re responsible for
          having a lawful basis to collect it and for honouring guests&apos; requests.
        </p>
        <p>You can export your data, or ask us to delete it, at any time.</p>
      </>
    ),
  },
  {
    id: "payments",
    title: "Payments and fees",
    body: (
      <>
        <p>
          Guest card and mobile-money payments are processed by Paystack under its own terms. We
          never see or store full card numbers. Payouts, refunds and chargebacks follow
          Paystack&apos;s rules and timelines.
        </p>
        <p>
          Paid plans are billed in advance for each period, as shown on the{" "}
          <Link href="/pricing">pricing page</Link>. You can cancel any time; the plan runs to the
          end of the period you&apos;ve paid for. We&apos;ll give you at least 30 days&apos; notice
          of any price change.
        </p>
      </>
    ),
  },
  {
    id: "service",
    title: "Availability and changes",
    body: (
      <p>
        We work to keep Nibbl running and secure, but we can&apos;t promise it will never be
        interrupted. We may change or improve features. If we remove something you rely on,
        we&apos;ll tell you in advance where we reasonably can.
      </p>
    ),
  },
  {
    id: "liability",
    title: "Liability",
    body: (
      <>
        <p>
          The service is provided &ldquo;as is&rdquo;. To the extent the law allows, we aren&apos;t
          liable for indirect losses such as lost profits, and our total liability in any 12 months
          is limited to the fees you paid us in that time.
        </p>
        <p>Nothing here limits liability that can&apos;t be limited by law.</p>
      </>
    ),
  },
  {
    id: "ending",
    title: "Ending the agreement",
    body: (
      <p>
        You can close your account at any time by contacting support. We may end the agreement if
        you seriously or repeatedly break these terms. After closure we keep your data for 30 days
        so you can export it, then delete it, except records we must keep by law, such as payment
        records.
      </p>
    ),
  },
  {
    id: "changes",
    title: "Changes to these terms",
    body: (
      <p>
        When we make a material change, we&apos;ll email account owners and ask you to accept the
        new terms in the app. The date at the top shows the current version.
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      label="Legal"
      title="Terms of Service"
      updated={TERMS_UPDATED}
      intro="The rules for restaurants using Nibbl, written to be read. If anything is unclear, ask us."
      sections={sections}
    />
  );
}
