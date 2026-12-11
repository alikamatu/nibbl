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

export type Plan = {
  id: "starter" | "growth" | "pro";
  name: string;
  d: string;
  monthlyGhs: number;
  yearlyGhs: number;
  onlineFee: string;
  tables: number;
  staff: number;
  branches: number;
  extraBranchGhs?: number;
  messages: string;
  items: string[];
  featured?: boolean;
};

export const plans: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    d: "Everything a table needs to order and pay.",
    monthlyGhs: 149,
    yearlyGhs: 1490,
    onlineFee: "1.5%",
    tables: 20,
    staff: 4,
    branches: 1,
    messages: "500, alerts and login codes only",
    items: [
      "Up to 20 tables, 4 staff logins, 1 branch",
      "1.5% online order fee (0% on tips)",
      "500 messages/month (alerts & login codes)",
      "QR table cards, live orders & waiter calls",
      "Coupons, digital receipts & customer list",
    ],
  },
  {
    id: "growth",
    name: "Growth",
    d: "Know your guests, run campaigns and expand branches.",
    monthlyGhs: 349,
    yearlyGhs: 3490,
    onlineFee: "1%",
    tables: 70,
    staff: 15,
    branches: 3,
    extraBranchGhs: 99,
    messages: "1,500, campaigns included",
    items: [
      "Everything in Starter",
      "Up to 70 tables, 15 staff logins, 3 branches",
      "Extra branches at GH₵ 99/month",
      "1% online order fee (0% on tips)",
      "1,500 messages/month — SMS, WhatsApp & email campaigns",
      "Customer tags, taste memory & feedback inbox",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    d: "Bring regulars back on autopilot across every location.",
    monthlyGhs: 749,
    yearlyGhs: 7490,
    onlineFee: "0.75%",
    tables: 200,
    staff: 50,
    branches: 15,
    extraBranchGhs: 99,
    messages: "4,000, campaigns included",
    items: [
      "Everything in Growth",
      "Up to 200 tables, 50 staff logins, 15 branches",
      "Extra branches at GH₵ 99/month",
      "0.75% online order fee (0% on tips)",
      "4,000 messages/month, streak rewards & automated win-back",
      "Quiet-hour coupons, analytics & sales statements",
    ],
    featured: true,
  },
];

/** Plan comparison rows: [label, starter, growth, pro]. */
export const comparison: Array<[string, boolean | string, boolean | string, boolean | string]> = [
  ["Monthly price", "GH₵ 149", "GH₵ 349", "GH₵ 749"],
  ["Yearly billing (2 months free)", "GH₵ 1,490/yr", "GH₵ 3,490/yr", "GH₵ 7,490/yr"],
  ["30-day free trial, no card needed", true, true, true],
  ["Online order fee", "1.5%", "1%", "0.75%"],
  ["Platform fee on guest tips", "0%", "0%", "0%"],
  ["Tables", "20", "70", "200"],
  ["Staff logins", "4", "15", "50"],
  ["Multiple branches", false, true, true],
  ["Branches included", "1", "3 (+GH₵ 99/mo extra)", "15 (+GH₵ 99/mo extra)"],
  [
    "Messages a month",
    "500 (alerts & login codes)",
    "1,500 (campaigns included)",
    "4,000 (campaigns included)",
  ],
  ["Digital menu with photos and modifiers", true, true, true],
  ["Orders, tables and QR table cards", true, true, true],
  ["Waiter calls: water, bill, help", true, true, true],
  ["Card and mobile money payments", true, true, true],
  ["Tips at checkout (5%, 10%, 15% or custom)", true, true, true],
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
    a: "Yes, on Growth (3 branches included) and Pro (15 branches included). Need more locations? You can add extra branches on Growth or Pro for GH₵ 99 a month each. Every branch shares one menu, customer list and set of coupons, and each staff member can be tied to a branch.",
  },
  {
    q: "Can guests stop marketing messages?",
    a: "Yes. Every campaign message carries an unsubscribe link, and a guest who unsubscribes stops receiving campaigns from that restaurant.",
  },
];
