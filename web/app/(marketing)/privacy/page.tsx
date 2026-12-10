import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/site/LegalPage";
import { TERMS_UPDATED } from "@/lib/legal";
import { pageMeta } from "@/lib/metadata";

export const metadata: Metadata = pageMeta({
  title: "Privacy Policy",
  description: "What Nibbl collects, why, who we share it with, and the choices you have.",
  path: "/privacy",
});

const sections: LegalSection[] = [
  {
    id: "who",
    title: "Who this covers",
    body: (
      <>
        <p>
          <strong>Restaurant teams.</strong> For the accounts owners and staff use to sign in, Nibbl
          decides how the data is used.
        </p>
        <p>
          <strong>Guests.</strong> When you order at a restaurant using Nibbl, that restaurant
          decides how your details are used, and we process them on its behalf. Ask the restaurant
          first about your data; we&apos;ll help it answer.
        </p>
      </>
    ),
  },
  {
    id: "collect",
    title: "What we collect",
    body: (
      <ul>
        <li>
          <strong>Account details:</strong> name, work email, role, and your password stored only as
          a one-way bcrypt hash that nobody can read.
        </li>
        <li>
          <strong>Restaurant details:</strong> name, logo, contact details, hours, menus and photos
          you add.
        </li>
        <li>
          <strong>Orders and receipts:</strong> what was ordered, at which table, totals and payment
          status.
        </li>
        <li>
          <strong>Guest contact details</strong> when a guest gives them, such as a phone number for
          a receipt or coupon.
        </li>
        <li>
          <strong>Security records:</strong> sign-in attempts, password changes and the time you
          accepted our terms.
        </li>
        <li>
          <strong>Technical data:</strong> IP address and browser type, used to keep the service
          secure and to limit abuse.
        </li>
      </ul>
    ),
  },
  {
    id: "use",
    title: "How we use it",
    body: (
      <ul>
        <li>
          To run the service: show menus, send orders to the kitchen, take payments and issue
          receipts.
        </li>
        <li>
          To keep accounts safe: confirm emails, reset passwords, block repeated guessing and send
          security notices.
        </li>
        <li>To answer support requests.</li>
        <li>
          To send product news, only if you opted in. Unsubscribe in{" "}
          <strong>Account &amp; security</strong> or from any newsletter.
        </li>
      </ul>
    ),
  },
  {
    id: "share",
    title: "Who we share it with",
    body: (
      <>
        <p>We don&apos;t sell personal data. We use a few providers to run Nibbl:</p>
        <ul>
          <li>
            <strong>Paystack</strong> to process payments.
          </li>
          <li>
            <strong>Resend</strong> to deliver account and support emails.
          </li>
          <li>
            <strong>Our cloud database and file storage hosts</strong> to keep data and images.
          </li>
          <li>
            <strong>SMS providers</strong> to send guest messages a restaurant chooses to send.
          </li>
        </ul>
        <p>
          Each one only gets what it needs and is bound to protect it. We may also disclose data
          where the law requires it.
        </p>
      </>
    ),
  },
  {
    id: "security",
    title: "How we protect it",
    body: (
      <ul>
        <li>All traffic is encrypted in transit with HTTPS.</li>
        <li>
          Passwords are hashed with bcrypt; reset and confirmation links are stored only as hashes
          and expire.
        </li>
        <li>Accounts lock for 15 minutes after repeated wrong passwords.</li>
        <li>Changing a password signs out every other device.</li>
        <li>Staff only see what their role needs.</li>
      </ul>
    ),
  },
  {
    id: "keep",
    title: "How long we keep it",
    body: (
      <p>
        Account and restaurant data is kept while the account is open, and deleted 30 days after it
        closes. Password-reset and confirmation links expire within 24 hours and are removed soon
        after. Payment records are kept as long as tax law requires.
      </p>
    ),
  },
  {
    id: "rights",
    title: "Your rights",
    body: (
      <p>
        Depending on where you live, including under Ghana&apos;s Data Protection Act 2012 and
        similar laws, you can ask to see, correct, export or delete your data, or object to how
        it&apos;s used. <Link href="/support">Contact support</Link> and we&apos;ll respond within
        30 days.
      </p>
    ),
  },
  {
    id: "cookies",
    title: "Cookies and storage",
    body: (
      <p>
        We don&apos;t use advertising or tracking cookies. Your browser stores a sign-in token so
        you stay signed in, and the guest menu remembers your basket on that device.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      label="Legal"
      title="Privacy Policy"
      updated={TERMS_UPDATED}
      intro="What we collect, why, and the choices you have. Short version: we use data to run your restaurant's ordering, keep accounts safe, and nothing else."
      sections={sections}
    />
  );
}
