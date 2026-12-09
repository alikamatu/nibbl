import type { CSSProperties, ReactNode } from "react";

/** CSS custom properties as a style object. */
export const v = (vars: Record<string, string | number>) => vars as CSSProperties;

/** Words that rise out of a mask one after another. Wrap them in an element with class "split" and data-reveal="split". */
export function Words({
  text,
  start = 0,
  className = "",
}: {
  text: string;
  start?: number;
  className?: string;
}) {
  const words = text.split(" ");
  return (
    <>
      {words.map((word, i) => (
        <span key={i}>
          <span className="w">
            <span className={className} style={v({ "--i": start + i })}>
              {word}
            </span>
          </span>
          {/* A trailing space keeps words apart for screen readers even when a <br> follows. */}{" "}
        </span>
      ))}
    </>
  );
}

export function Arrow({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <path
        d="M4 10h11m0 0-4.5-4.5M15 10l-4.5 4.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Bell({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <path
        d="M10 3a4.5 4.5 0 0 0-4.5 4.5c0 4-1.5 5.5-1.5 5.5h12s-1.5-1.5-1.5-5.5A4.5 4.5 0 0 0 10 3Zm-1.6 13a1.7 1.7 0 0 0 3.2 0"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Repeat({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <path
        d="M4 9V8a3 3 0 0 1 3-3h9m0 0-2.5-2.5M16 5l-2.5 2.5M16 11v1a3 3 0 0 1-3 3H4m0 0 2.5 2.5M4 15l2.5-2.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Star({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 20 20" className="h-7 w-7 md:h-8 md:w-8" aria-hidden="true">
      <path
        d="m10 2.5 2.3 4.8 5.2.7-3.8 3.6.9 5.2L10 14.3l-4.6 2.5.9-5.2L2.5 8l5.2-.7L10 2.5Z"
        fill={on ? "#2E5BFF" : "#DCE4EE"}
      />
    </svg>
  );
}

export function Mark({
  className = "h-6 w-6",
  dark = false,
}: {
  className?: string;
  dark?: boolean;
}) {
  const cells = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [2, 1],
    [0, 2],
    [1, 2],
    [2, 2],
  ];
  return (
    <svg viewBox="0 0 84 84" className={className} aria-hidden="true">
      {cells.map(([x, y]) => (
        <rect
          key={`${x}-${y}`}
          x={x * 30}
          y={y * 30}
          width="24"
          height="24"
          rx="6"
          fill={x === 1 && y === 1 ? (dark ? "#C8F34D" : "#2E5BFF") : dark ? "#fff" : "#0B1F33"}
        />
      ))}
    </svg>
  );
}

/* ---------- Hero showcase ---------- */

const menu = [
  { n: "Margherita", d: "Tomato, mozzarella, basil", p: "11.00", img: "/menu/margherita.jpg" },
  { n: "Pepperoni", d: "Cupped pepperoni, tomato", p: "13.00", img: "/menu/pepperoni.jpg" },
  { n: "Garden bowl", d: "Greens, grains, herbs", p: "9.50", img: "/menu/garden-bowl.jpg" },
];

export function PhoneMock() {
  return (
    <div className="phone">
      <div className="phone-screen">
        <div className="flex items-center justify-between">
          <Mark className="h-5 w-5" />
          <span className="font-mono text-[10px] font-bold tracking-[0.14em] text-slate">
            TABLE 12
          </span>
        </div>
        <p className="mt-5 text-[11px] text-slate">Olive &amp; Oak</p>
        <p className="font-heading text-[24px] font-extrabold leading-[1.05] tracking-[-0.04em] text-midnight">
          Welcome back, Ama.
        </p>
        <span className="mt-2 inline-block rounded-full bg-lime px-2.5 py-1 text-[10px] font-semibold text-midnight">
          A thank-you is saved for you.
        </span>

        <div className="mt-4 rounded-[20px] bg-white p-3.5 shadow-[0_8px_24px_-16px_rgba(11,31,51,.35)]">
          <div className="flex items-start justify-between">
            <div>
              <p className="font-mono text-[9px] font-bold tracking-[0.14em] text-slate">
                THE USUAL
              </p>
              <p className="mt-1.5 text-[12px] text-midnight">Margherita · 2 × Iced latte</p>
              <p className="mt-1 font-mono text-[11px] text-midnight">GH₵ 19.50</p>
            </div>
            <span className="rounded-full bg-scan px-3 py-1.5 text-[11px] font-semibold text-white">
              Add
            </span>
          </div>
        </div>

        <div className="mt-4 flex gap-1.5">
          {["Pizza", "Bowls", "Drinks", "Sweet"].map((c, i) => (
            <span
              key={c}
              className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${i === 0 ? "bg-scan text-white" : "bg-white text-midnight"}`}
            >
              {c}
            </span>
          ))}
        </div>

        <div className="mt-3 space-y-2.5">
          {menu.map((m) => (
            <div key={m.n} className="flex items-center gap-3">
              <img src={m.img} alt="" className="h-12 w-12 rounded-[14px] object-cover" />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-bold text-midnight">{m.n}</p>
                <p className="truncate text-[10px] text-slate">{m.d}</p>
                <p className="font-mono text-[10px] text-midnight">GH₵ {m.p}</p>
              </div>
              <span className="grid h-6 w-6 place-items-center rounded-full bg-scan text-[14px] leading-none text-white">
                +
              </span>
            </div>
          ))}
        </div>

        <div className="absolute inset-x-0 bottom-0 flex gap-2 bg-gradient-to-t from-paper from-60% to-transparent px-3 pb-3 pt-10">
          <span className="flex-1 rounded-full bg-white py-2.5 text-center text-[11px] font-semibold text-midnight">
            Call waiter
          </span>
          <span className="flex-1 rounded-full bg-scan py-2.5 text-center text-[11px] font-semibold text-white">
            Order · 2
          </span>
        </div>
      </div>
    </div>
  );
}

export function FloatCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`float-card ${className}`}>{children}</div>;
}

export function BoardSnippet() {
  return (
    <FloatCard className="w-[260px]">
      <p className="font-mono text-[10px] font-bold tracking-[0.14em] text-slate">LIVE ORDERS</p>
      <div className="mt-3 space-y-2">
        {[
          ["T12", "Margherita, 2 × Iced latte", "New", "bg-scan text-white"],
          ["T4", "Smoky burger", "Preparing", "bg-mist text-midnight"],
          ["T9", "Chocolate tart", "Ready", "bg-lime text-midnight"],
        ].map(([t, d, s, cls]) => (
          <div key={t} className="flex items-center gap-2.5 rounded-[14px] bg-paper px-3 py-2">
            <span className="font-mono text-[11px] font-bold text-midnight">{t}</span>
            <span className="min-w-0 flex-1 truncate text-[11px] text-slate">{d}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>{s}</span>
          </div>
        ))}
      </div>
    </FloatCard>
  );
}

export function WaiterChip() {
  return (
    <div className="float-card flex items-center gap-3 !rounded-full !py-2.5 !pl-2.5 !pr-5">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-scan text-white">
        <Bell />
      </span>
      <div className="text-left">
        <p className="text-[12px] font-semibold text-midnight">Table 12 asked for the bill</p>
        <p className="text-[11px] text-slate">just now</p>
      </div>
    </div>
  );
}

export function ReceiptChip() {
  return (
    <FloatCard className="w-[220px]">
      <div className="flex items-center justify-between">
        <p className="font-mono text-[10px] font-bold tracking-[0.14em] text-slate">RECEIPT</p>
        <span className="h-2 w-2 rounded-full bg-lime ring-4 ring-lime/30" />
      </div>
      <p className="mt-2 font-mono text-[13px] font-bold text-midnight">NBL-000482</p>
      <div className="mt-3 space-y-1 font-mono text-[11px] text-slate">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>19.50</span>
        </div>
        <div className="flex justify-between">
          <span>Coupon</span>
          <span>−2.00</span>
        </div>
        <div className="flex justify-between border-t border-dashed border-mist pt-1.5 font-bold text-midnight">
          <span>Total</span>
          <span>GH₵ 20.48</span>
        </div>
      </div>
    </FloatCard>
  );
}

/* ---------- Step visuals ---------- */

export function ScanVisual() {
  const n = 9;
  const cells: Array<{ on: boolean; blue: boolean; i: number }> = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const finder = (x < 3 && y < 3) || (x > 5 && y < 3) || (x < 3 && y > 5);
      const noise = (x * 7 + y * 13 + x * y * 3) % 5 < 2;
      cells.push({ on: finder || noise, blue: x === 4 && y === 4, i: x + y });
    }
  }
  return (
    <div data-reveal="fade" className="scan-visual">
      <div className="qr">
        {cells.map((c, k) => (
          <span
            key={k}
            className={`m ${c.on || c.blue ? "" : "off"} ${c.blue ? "blue" : ""}`}
            style={v({ "--k": c.i })}
          />
        ))}
      </div>
      <span className="scan-line" />
      <span className="corner tl" />
      <span className="corner tr" />
      <span className="corner bl" />
      <span className="corner br" />
      <div className="absolute -bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-midnight px-4 py-2.5 text-[13px] font-semibold text-white shadow-[0_18px_40px_-18px_rgba(11,31,51,.7)]">
        <span className="h-2 w-2 rounded-full bg-lime" /> Menu open · no app needed
      </div>
    </div>
  );
}

export function OrderVisual() {
  return (
    <div className="relative mx-auto w-full max-w-[420px]">
      <div
        data-reveal
        style={v({ "--d": "120ms" })}
        className="rounded-[32px] bg-white p-6 text-midnight shadow-[0_40px_80px_-40px_rgba(11,31,51,.55)]"
      >
        <p className="font-mono text-[11px] font-bold tracking-[0.14em] text-slate">
          TABLE 12 · YOUR ORDER
        </p>
        <div className="mt-5 space-y-4">
          {[
            ["/menu/margherita.jpg", "Margherita", "1", "11.00"],
            ["/menu/iced-latte.jpg", "Iced latte", "2", "8.50"],
          ].map(([img, n, q, p]) => (
            <div key={n} className="flex items-center gap-4">
              <img src={img} alt="" className="h-14 w-14 rounded-[18px] object-cover" />
              <div className="flex-1">
                <p className="font-semibold">{n}</p>
                <p className="text-sm text-slate">× {q}</p>
              </div>
              <p className="font-mono text-sm">GH₵ {p}</p>
            </div>
          ))}
        </div>
        <div className="mt-5 flex items-center justify-between rounded-[18px] bg-paper px-4 py-3 font-mono text-sm">
          <span className="text-slate">Subtotal</span>
          <span className="font-bold">GH₵ 19.50</span>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <span className="rounded-full bg-scan py-3 text-center text-sm font-semibold text-white">
            Pay now
          </span>
          <span className="rounded-full bg-paper py-3 text-center text-sm font-semibold">
            Pay later
          </span>
        </div>
      </div>
      <div
        data-reveal
        style={v({ "--d": "320ms" })}
        className="absolute -bottom-8 -left-4 md:-left-10"
      >
        <div className="float-y flex items-center gap-2 rounded-full bg-midnight py-2 pl-2 pr-4 text-sm font-semibold text-white shadow-[0_24px_50px_-20px_rgba(11,31,51,.8)]">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-lime text-midnight">
            <Bell />
          </span>
          Water · Bill · Help
        </div>
      </div>
    </div>
  );
}

export function ComeBackVisual() {
  return (
    <div className="relative mx-auto h-[380px] w-full max-w-[440px]">
      <div data-reveal style={v({ "--d": "100ms" })} className="absolute left-0 top-2 w-[82%]">
        <div className="rounded-[28px] bg-white/10 p-5 backdrop-blur">
          <p className="text-sm text-white/70">Olive &amp; Oak</p>
          <p className="mt-1 font-heading text-2xl font-bold tracking-tight text-white">
            Welcome back, Ama. The usual?
          </p>
          <div className="mt-4 flex items-center gap-2 text-sm text-white/80">
            <Repeat /> Margherita · 2 × Iced latte
          </div>
        </div>
      </div>
      <div data-reveal style={v({ "--d": "260ms" })} className="absolute bottom-6 right-0 w-[78%]">
        <div className="ticket rotate-[-4deg]">
          <p className="font-mono text-[11px] font-bold tracking-[0.14em]">NEXT VISIT</p>
          <p className="mt-2 font-heading text-[28px] font-extrabold leading-[1.05] tracking-[-0.04em]">
            A thank-you is saved for you.
          </p>
          <div className="mt-4 flex items-center justify-between font-mono text-xs">
            <span>AMA-7K4Q</span>
            <span>15% off next visit</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Feature visuals ---------- */

export function KanbanVisual() {
  const cols = ["New", "Preparing", "Ready", "Served"];
  return (
    <div className="kanban">
      {cols.map((c, i) => (
        <div key={c} className="col">
          <p className="font-mono text-[10px] font-bold tracking-[0.14em] text-slate">
            {c.toUpperCase()}
          </p>
          <div className="mt-2 space-y-1.5">
            {Array.from({ length: [2, 1, 2, 1][i] }).map((_, k) => (
              <div key={k} className="tk">
                <span className="font-mono text-[10px] font-bold">
                  T{[4, 7, 9, 2, 11, 5][i + k]}
                </span>
                <span className="mt-1 block h-1.5 w-3/4 rounded-full bg-mist" />
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="tk moving" aria-hidden="true">
        <span className="font-mono text-[10px] font-bold">T12</span>
        <span className="mt-1 block h-1.5 w-3/4 rounded-full bg-white/50" />
      </div>
    </div>
  );
}

export function SharedVisual() {
  return (
    <div className="flex items-center gap-4">
      <div className="flex -space-x-3">
        {[
          ["A", "bg-scan text-white"],
          ["K", "bg-midnight text-white"],
          ["J", "bg-lime text-midnight"],
        ].map(([l, cls], i) => (
          <span key={l} className={`avatar ${cls}`} style={v({ "--k": i })}>
            {l}
          </span>
        ))}
      </div>
      <Arrow className="h-5 w-5 text-slate" />
      <span className="rounded-full bg-paper px-4 py-2 text-sm font-semibold text-midnight">
        One order · split
      </span>
    </div>
  );
}

export function UsualVisual() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="rounded-full bg-paper px-4 py-2 text-sm text-midnight">
        Margherita · 2 × Iced latte
      </span>
      <span className="pulse-ring inline-flex items-center gap-2 rounded-full bg-scan px-4 py-2 text-sm font-semibold text-white">
        <Repeat /> Order again
      </span>
    </div>
  );
}

export function QuietVisual() {
  const bars = [62, 88, 74, 40, 22, 26, 58, 92, 80, 54];
  return (
    <div className="w-full">
      <div className="bars">
        {bars.map((h, i) => (
          <span
            key={i}
            className={i === 4 || i === 5 ? "quiet" : ""}
            style={v({ "--h": `${h}%`, "--k": i })}
          />
        ))}
      </div>
      <div className="mt-2 flex justify-between font-mono text-[10px] text-slate">
        <span>12</span>
        <span>3–5pm</span>
        <span>9pm</span>
      </div>
    </div>
  );
}

export function PrivateVisual() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex">
        {[1, 2, 3, 4, 5].map((s) => (
          <Star key={s} on={s <= 2} />
        ))}
      </div>
      <Arrow className="h-5 w-5 text-slate" />
      <span className="rounded-full bg-midnight px-4 py-2 text-sm font-semibold text-white">
        To the manager
      </span>
    </div>
  );
}

export function WinBackVisual() {
  const stops = [
    ["Day 1", "A thank-you"],
    ["Day 7", "Coupon reminder"],
    ["Day 21", "A gentle note"],
  ];
  return (
    <div className="winback">
      <span className="track">
        <span className="fill" />
      </span>
      <div className="grid grid-cols-3">
        {stops.map(([d, t], i) => (
          <div
            key={d}
            className={`stop ${i === 0 ? "text-left" : i === 1 ? "text-center" : "text-right"}`}
            style={v({ "--k": i })}
          >
            <span className={`dot ${i === 0 ? "" : i === 1 ? "mx-auto" : "ml-auto"}`} />
            <p className="mt-5 font-mono text-xs font-bold tracking-[0.14em] text-scan">
              {d.toUpperCase()}
            </p>
            <p className="mt-1 font-heading text-xl font-bold tracking-tight text-midnight md:text-2xl">
              {t}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RippleGrid() {
  const n = 7;
  const cells = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dist = Math.hypot(x - 3, y - 3);
      const tone = x === 3 && y === 3 ? "lime" : (x + y * 3) % 7 === 0 ? "deep" : "";
      cells.push(
        <span key={`${x}-${y}`} className={tone} style={v({ "--dist": dist.toFixed(2) })} />
      );
    }
  }
  return (
    <div className="ripple" aria-hidden="true">
      {cells}
    </div>
  );
}
