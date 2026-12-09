/** One place for the facts the marketing pages, metadata and structured data share. */

export const site = {
  name: "Nibbl",
  tagline: "The menu that brings them back.",
  line: "Scan. Order. Nibbl.",
  description:
    "Nibbl is a QR menu and ordering platform for restaurants. Guests scan, order, pay or call a waiter with no app, and every visit builds a customer relationship you can follow up on.",
  url: (process.env.NEXT_PUBLIC_SITE_URL || "https://nibbl.menu").replace(/\/$/, ""),
  locale: "en",
  demoTable: "/t/olive-table-12",
} as const;

export const absoluteUrl = (path = "/") => `${site.url}${path.startsWith("/") ? path : `/${path}`}`;

export type Feature = { id: string; t: string; d: string; short: string };

export const features: Feature[] = [
  {
    id: "live-orders",
    t: "Live orders",
    short: "One board for kitchen and floor",
    d: "New, preparing, ready, served. The kitchen and the floor see the same board.",
  },
  {
    id: "shared-table",
    t: "Shared table",
    short: "One order, split the bill",
    d: "Everyone on the table adds to one order, then splits the bill.",
  },
  {
    id: "the-usual",
    t: "The usual",
    short: "Reorder in one tap",
    d: "Returning guests see their last order first, and can order it again in one tap.",
  },
  {
    id: "quiet-hours",
    t: "Quiet hours",
    short: "Fill the slow window",
    d: "Spot the slow window and offer a coupon that only works then.",
  },
  {
    id: "private-word",
    t: "A private word",
    short: "Low ratings reach the manager",
    d: "A low rating goes to the manager while the guest is still at the table.",
  },
  {
    id: "win-back",
    t: "Win-back",
    short: "Day 1, 7 and 21 follow-ups",
    d: "A thank-you on day 1, a coupon reminder on day 7, a gentle note on day 21.",
  },
];

export type Plan = { id: string; name: string; d: string; items: string[]; featured?: boolean };

export const plans: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    d: "Everything a table needs to order and pay.",
    items: [
      "Menu, orders and tables",
      "QR table cards",
      "Waiter calls",
      "Coupons and receipts",
      "Basic customer list",
    ],
  },
  {
    id: "growth",
    name: "Growth",
    d: "Know your guests and talk to them.",
    items: [
      "Everything in Starter",
      "Customer tags",
      "SMS, WhatsApp and email campaigns",
      "Taste memory: the usual",
      "Feedback inbox",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    d: "Bring them back on autopilot.",
    items: [
      "Everything in Growth",
      "Quiet-hour coupons",
      "Streak rewards",
      "Automated win-back",
      "Analytics and sales statements",
      "More than one branch",
    ],
    featured: true,
  },
];

/** Plan comparison rows: [label, starter, growth, pro]. */
export const comparison: Array<[string, boolean, boolean, boolean]> = [
  ["Digital menu with photos and modifiers", true, true, true],
  ["Orders, tables and QR table cards", true, true, true],
  ["Waiter calls: water, bill, help", true, true, true],
  ["Card and mobile money payments", true, true, true],
  ["Pay later, marked paid at the counter", true, true, true],
  ["Coupons and receipts", true, true, true],
  ["Basic customer list", true, true, true],
  ["Customer tags", false, true, true],
  ["SMS, WhatsApp and email campaigns", false, true, true],
  ["Taste memory: the usual", false, true, true],
  ["Feedback inbox", false, true, true],
  ["Quiet-hour coupons", false, false, true],
  ["Streak rewards", false, false, true],
  ["Automated win-back on day 1, 7 and 21", false, false, true],
  ["Analytics and sales statements", false, false, true],
  ["More than one branch", false, false, true],
];

export type QA = { q: string; a: string };

/** Written as direct answers so search and answer engines can quote them as they are. */
export const faqs: QA[] = [
  {
    q: "What is Nibbl?",
    a: "Nibbl is a QR menu and ordering platform for restaurants. Guests scan a code on the table to see the menu, order, pay or call a waiter. The restaurant gets a live order board, receipts, coupons and a customer list it can follow up with.",
  },
  {
    q: "Do guests need to download an app or make an account?",
    a: "No. Guests point their phone camera at the table card and the menu opens in the browser. There is no app to install and no password.",
  },
  {
    q: "How do guests pay?",
    a: "Guests can pay at the table by card or mobile money through Paystack, or choose pay later. With pay later, the order goes to the kitchen and a waiter marks it paid at the counter, which creates the receipt.",
  },
  {
    q: "Can everyone at a table order together and split the bill?",
    a: "Yes. Everyone who scans the same table adds to one shared order, and the table can split the bill when it is time to pay.",
  },
  {
    q: "How does Nibbl bring guests back?",
    a: "Each paid visit can issue a next-visit coupon, returning guests see their usual order first, and on Pro, streak rewards and automated win-back messages on day 1, day 7 and day 21 keep the conversation going.",
  },
  {
    q: "Which currencies does Nibbl support?",
    a: "Each restaurant sets its own ISO 4217 currency code, such as GHS. Every price, receipt and statement is shown in that currency.",
  },
  {
    q: "Who on my team can use Nibbl?",
    a: "There are four roles. Owners manage settings, staff and branches. Managers run the menu, coupons, customers, campaigns and analytics. Waiters handle served orders, calls and counter payments. The kitchen moves orders from new to preparing to ready.",
  },
  {
    q: "Can I run more than one branch?",
    a: "Yes, on the Pro plan. Every branch shares one menu, customer list and set of coupons, and each staff member can be tied to a branch.",
  },
  {
    q: "Can guests stop marketing messages?",
    a: "Yes. Every campaign message carries an unsubscribe link, and a guest who unsubscribes stops receiving campaigns from that restaurant.",
  },
];
