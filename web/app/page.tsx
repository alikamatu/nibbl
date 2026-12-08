import Link from "next/link";
import { Logo } from "@/components/Logo";

const steps = [
  { k: "01", t: "Scan", d: "A guest points their camera at the table card. The menu opens. No app, no account." },
  { k: "02", t: "Order", d: "They add dishes, pay now or pay later, or call a waiter for water, the bill or help." },
  { k: "03", t: "Come back", d: "A next-visit coupon, a receipt, and a welcome that remembers the usual." },
];

const features = [
  { t: "Live orders", d: "New, preparing, ready, served. The kitchen and the floor see the same board." },
  { t: "Shared table", d: "Everyone on the table adds to one order, then splits the bill." },
  { t: "The usual", d: "Returning guests see their last order first, and can order it again in one tap." },
  { t: "Quiet hours", d: "Spot the slow window and offer a coupon that only works then." },
  { t: "A private word", d: "A low rating goes to the manager while the guest is still at the table." },
  { t: "Win-back", d: "A thank-you on day 1, a coupon reminder on day 7, a gentle note on day 21." },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-paper">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <nav className="flex items-center gap-3 text-sm">
          <Link href="/t/olive-table-12" className="hidden text-slate sm:inline">See a table</Link>
          <Link href="/login" className="btn btn-ghost !py-2 !px-4 text-sm">Staff sign in</Link>
          <Link href="/login" className="btn btn-primary !py-2 !px-4 text-sm">Get your tables on Nibbl</Link>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-6 pb-24">
        <section className="grid items-end gap-10 py-10 lg:grid-cols-[1.3fr_.7fr]">
          <div>
            <p className="label text-scan">nibbl.menu</p>
            <h1 className="mt-3 max-w-3xl text-5xl font-extrabold leading-[1.05] tracking-tight text-midnight md:text-7xl">
              The menu that brings them back.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-midnight">
              Most QR-menu tools only digitise the menu. Nibbl digitises the relationship with the customer, and gives restaurants a reason to see the same faces again.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/login" className="btn btn-primary">Get your tables on Nibbl</Link>
              <Link href="/t/olive-table-12" className="btn btn-ghost">See a table</Link>
            </div>
            <p className="mt-8 flex flex-wrap items-center gap-2 text-2xl font-extrabold tracking-tight">
              <span>Scan. Order.</span>
              <span className="rounded-md bg-lime px-2 py-0.5 text-midnight">Nibbl.</span>
            </p>
          </div>
          <aside className="rounded-xl bg-scan p-8 text-white">
            <p className="label text-white/80">For the restaurant</p>
            <p className="mt-4 font-heading text-3xl font-extrabold leading-tight tracking-tight">
              Faster service at the table. More regulars through the door.
            </p>
            <p className="mt-4 text-white/90">
              Guests scan, order, pay or call a waiter, and every visit builds a customer relationship you can follow up on.
            </p>
          </aside>
        </section>

        <section className="mt-6 grid gap-4 md:grid-cols-3">
          {steps.map((s) => (
            <article key={s.k} className="card p-6">
              <p className="label text-slate">{s.k}</p>
              <h2 className="mt-3 text-2xl font-extrabold">{s.t}</h2>
              <p className="mt-2 text-slate">{s.d}</p>
            </article>
          ))}
        </section>

        <section className="mt-16">
          <h2 className="text-4xl font-extrabold tracking-tight">What the table and the team get</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {features.map((f) => (
              <article key={f.t} className="card p-6">
                <h3 className="text-xl font-bold">{f.t}</h3>
                <p className="mt-2 text-slate">{f.d}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-16 grid gap-4 md:grid-cols-3">
          {[
            ["Starter", "Menu, orders, tables, waiter calls, coupons and receipts."],
            ["Growth", "Customer list with tags, and campaigns by SMS, WhatsApp or email."],
            ["Pro", "Quiet-hour coupons, streak rewards, win-back, analytics and more than one branch."],
          ].map(([name, d]) => (
            <article key={name} className="rounded-xl bg-midnight p-6 text-white">
              <p className="label text-lime">{name}</p>
              <p className="mt-3 text-white/90">{d}</p>
            </article>
          ))}
        </section>
      </main>

      <footer className="bg-midnight text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-8">
          <Logo variant="dark" className="h-7 w-auto" />
          <p>The menu that brings them back.</p>
          <p className="text-mist">nibbl.menu</p>
        </div>
      </footer>
    </div>
  );
}
