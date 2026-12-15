"use client";

import { money } from "./format";
import type { PaperWidth } from "./kitchenPrefs";

export type ThermalOrderLine = {
  id?: string;
  name: string;
  photoUrl?: string;
  qty: number;
  unitPrice?: number;
  lineTotal?: number;
  modifiers?: { group?: string; name: string; price?: number }[];
  notes?: string;
  done?: boolean;
};

export type ThermalKitchenOrder = {
  id: string;
  number: string;
  tableLabel: string;
  guestName?: string;
  status: string;
  paymentStatus?: string;
  createdAt: string;
  acceptedAt?: string;
  kitchenPrintCount?: number;
  lines: ThermalOrderLine[];
};

export type ThermalReceipt = {
  number: string;
  restaurantName: string;
  branchName?: string;
  address?: string;
  phone?: string;
  contactEmail?: string;
  website?: string;
  tableLabel: string;
  guestName?: string;
  createdAt: string;
  lines: ThermalOrderLine[];
  subtotal: number;
  discount?: number;
  couponLabel?: string;
  serviceCharge?: number;
  serviceBps?: number;
  tax?: number;
  taxLabel?: string;
  tip?: number;
  total: number;
  paymentMethod?: string;
  cashTendered?: number;
  cashChange?: number;
  currency?: string;
  couponCode?: string;
  couponOffer?: string;
  couponTerms?: string;
  verifyUrl?: string;
};

function esc(value?: string | null): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatStamp(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toLocaleString();
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function thermalBaseCss(paper: PaperWidth): string {
  const widthMm = paper === "58mm" ? 58 : 80;
  const contentMm = paper === "58mm" ? 52 : 72;
  const baseFont = paper === "58mm" ? "11px" : "12.5px";
  return `
    @page {
      size: ${widthMm}mm auto;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: ${widthMm}mm;
      background: #ffffff;
      color: #000000;
      font-family: "SF Mono", "JetBrains Mono", Menlo, Consolas, "Courier New", monospace;
      font-size: ${baseFont};
      line-height: 1.35;
    }
    .roll {
      width: ${contentMm}mm;
      margin: 0 auto;
      padding: 4mm 0 10mm 0;
    }
    .center { text-align: center; }
    .right { text-align: right; }
    .bold { font-weight: 700; }
    .upper { text-transform: uppercase; letter-spacing: 0.06em; }
    .rule {
      border: 0;
      border-top: 1px dashed #000000;
      margin: 3mm 0;
    }
    .rule-solid {
      border: 0;
      border-top: 2px solid #000000;
      margin: 3mm 0;
    }
    .banner {
      background: #000000;
      color: #ffffff;
      text-align: center;
      font-weight: 800;
      padding: 2mm 2.5mm;
      font-size: ${paper === "58mm" ? "16px" : "20px"};
      letter-spacing: 0.04em;
      margin: 2mm 0;
    }
    .reprint-tag {
      border: 2px solid #000000;
      text-align: center;
      font-weight: 800;
      padding: 1mm 2mm;
      font-size: 11px;
      letter-spacing: 0.08em;
      margin-bottom: 2mm;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      gap: 2mm;
      font-size: ${paper === "58mm" ? "10px" : "11.5px"};
    }
    .k-item {
      padding: 2.2mm 0;
      border-bottom: 1px dotted #000000;
    }
    .k-item:last-child { border-bottom: 0; }
    .k-line {
      display: flex;
      align-items: flex-start;
      gap: 2.5mm;
      font-size: ${paper === "58mm" ? "13px" : "15.5px"};
      font-weight: 800;
      line-height: 1.25;
    }
    .k-qty {
      min-width: 8mm;
      font-size: ${paper === "58mm" ? "15px" : "18px"};
      font-weight: 900;
    }
    .k-mod {
      margin: 0.8mm 0 0 10.5mm;
      font-size: ${paper === "58mm" ? "11px" : "12.5px"};
      font-weight: 700;
    }
    .k-note {
      margin: 1.5mm 0 0 8mm;
      border: 1.5px solid #000000;
      padding: 1.2mm 2mm;
      font-size: ${paper === "58mm" ? "11px" : "12.5px"};
      font-weight: 800;
    }
    .r-venue {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: ${paper === "58mm" ? "16px" : "19px"};
      font-weight: 800;
      line-height: 1.15;
    }
    .r-sub {
      font-size: ${paper === "58mm" ? "10px" : "11px"};
      margin-top: 0.8mm;
    }
    .r-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 2mm;
      margin: 1.2mm 0;
    }
    .r-mod {
      display: flex;
      justify-content: space-between;
      gap: 2mm;
      padding-left: 4mm;
      font-size: ${paper === "58mm" ? "10px" : "11px"};
    }
    .r-total {
      display: flex;
      justify-content: space-between;
      font-size: ${paper === "58mm" ? "15px" : "18px"};
      font-weight: 900;
      margin-top: 2mm;
    }
    .coupon-box {
      margin-top: 3.5mm;
      border: 2px dashed #000000;
      padding: 2.5mm;
      text-align: center;
    }
    .coupon-code {
      font-size: ${paper === "58mm" ? "15px" : "18px"};
      font-weight: 900;
      letter-spacing: 0.14em;
      margin: 1.2mm 0;
    }
    .cut-feed {
      height: 8mm;
    }
  `;
}

export function buildKitchenTicketHtml(
  order: ThermalKitchenOrder,
  options?: {
    restaurantName?: string;
    paperWidth?: PaperWidth;
    reprint?: boolean;
    copyIndex?: number;
    totalCopies?: number;
  }
): string {
  const paper = options?.paperWidth || "80mm";
  const isReprint = options?.reprint || (order.kitchenPrintCount ?? 0) > 0;
  const totalItems = order.lines.reduce((s, l) => s + l.qty, 0);
  const copyLabel =
    options?.totalCopies && options.totalCopies > 1
      ? `COPY ${options.copyIndex ?? 1}/${options.totalCopies}`
      : "";

  const itemsHtml = order.lines
    .map((line) => {
      const mods = (line.modifiers || [])
        .filter((m) => m.name)
        .map((m) => `<div class="k-mod">+ ${esc(m.group ? `${m.group}: ${m.name}` : m.name)}</div>`)
        .join("");
      const note = line.notes?.trim()
        ? `<div class="k-note">NOTE: ${esc(line.notes.trim())}</div>`
        : "";
      return `
        <div class="k-item">
          <div class="k-line">
            <span class="k-qty">${line.qty}x</span>
            <span>${esc(line.name)}</span>
          </div>
          ${mods}
          ${note}
        </div>
      `;
    })
    .join("");

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Kitchen Ticket ${esc(order.number)}</title>
    <style>${thermalBaseCss(paper)}</style>
  </head>
  <body>
    <div class="roll">
      ${isReprint ? `<div class="reprint-tag">*** REPRINT ${(order.kitchenPrintCount ?? 0) + 1} ***</div>` : ""}
      ${options?.restaurantName ? `<div class="center bold upper">${esc(options.restaurantName)}</div>` : ""}
      <div class="center upper" style="font-size:11px;margin-top:0.8mm;">KITCHEN TICKET ${esc(copyLabel)}</div>
      <div class="banner">${esc(order.tableLabel || "TABLE")}</div>
      <div class="meta-row bold">
        <span>${esc(order.number || order.id.slice(-6).toUpperCase())}</span>
        <span>${esc(formatStamp(order.acceptedAt || order.createdAt))}</span>
      </div>
      ${order.guestName ? `<div class="meta-row"><span>Guest: ${esc(order.guestName)}</span></div>` : ""}
      <hr class="rule-solid" />
      ${itemsHtml}
      <hr class="rule-solid" />
      <div class="meta-row bold" style="font-size:13px;">
        <span>TOTAL ITEMS</span>
        <span>${totalItems}</span>
      </div>
      <div class="center" style="margin-top:2.5mm;font-size:10.5px;">Printed ${esc(formatStamp())}</div>
      <div class="cut-feed"></div>
    </div>
  </body>
</html>`;
}

export function buildGuestReceiptHtml(
  rec: ThermalReceipt,
  options?: { paperWidth?: PaperWidth }
): string {
  const paper = options?.paperWidth || "80mm";
  const ccy = rec.currency || "GHS";
  const isUnpaid = !rec.paymentMethod;
  const payText =
    rec.paymentMethod === "counter"
      ? "Paid at counter"
      : rec.paymentMethod === "mobile_money"
        ? "Paid via Mobile Money"
        : rec.paymentMethod === "card"
          ? "Paid by Card"
          : rec.paymentMethod
            ? `Paid (${rec.paymentMethod.replace(/_/g, " ")})`
            : "UNPAID — Pay at counter";

  const linesHtml = (rec.lines || [])
    .map((line) => {
      const unitAmt = (line.unitPrice || 0) * line.qty;
      const mods = (line.modifiers || [])
        .filter((m) => m.name)
        .map(
          (m) => `
          <div class="r-mod">
            <span>+ ${esc(m.name)}</span>
            <span>${m.price ? esc(money(m.price * line.qty, ccy)) : ""}</span>
          </div>`
        )
        .join("");
      return `
        <div>
          <div class="r-row">
            <span class="bold">${line.qty}x ${esc(line.name)}</span>
            <span class="bold">${esc(money(unitAmt || line.lineTotal || 0, ccy))}</span>
          </div>
          ${mods}
        </div>
      `;
    })
    .join("");

  const contacts = [rec.phone, rec.contactEmail, rec.website?.replace(/^https?:\/\//, "")]
    .filter(Boolean)
    .join(" · ");

  const couponHtml = rec.couponCode
    ? `
      <div class="coupon-box">
        <div class="bold upper" style="font-size:10.5px;">Next-visit reward</div>
        <div class="coupon-code">${esc(rec.couponCode)}</div>
        ${rec.couponOffer ? `<div class="bold">${esc(rec.couponOffer)}</div>` : ""}
        ${rec.couponTerms ? `<div style="font-size:10px;margin-top:0.8mm;">${esc(rec.couponTerms)}</div>` : ""}
      </div>
    `
    : "";

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Receipt ${esc(rec.number)}</title>
    <style>${thermalBaseCss(paper)}</style>
  </head>
  <body>
    <div class="roll">
      <div class="center r-venue">${esc(rec.restaurantName)}</div>
      ${rec.branchName && rec.branchName.toLowerCase() !== rec.restaurantName.toLowerCase() ? `<div class="center bold" style="font-size:11px;margin-top:0.5mm;">${esc(rec.branchName)}</div>` : ""}
      ${rec.address ? `<div class="center r-sub">${esc(rec.address)}</div>` : ""}
      ${contacts ? `<div class="center r-sub">${esc(contacts)}</div>` : ""}
      <hr class="rule" />
      <div class="meta-row bold">
        <span>${isUnpaid ? "BILL" : "RECEIPT"} ${esc(rec.number)}</span>
        <span>${esc(rec.tableLabel)}</span>
      </div>
      <div class="meta-row">
        <span>${esc(formatStamp(rec.createdAt))}</span>
        ${rec.guestName ? `<span>${esc(rec.guestName)}</span>` : ""}
      </div>
      <hr class="rule" />
      ${linesHtml}
      <hr class="rule" />
      <div class="r-row">
        <span>Subtotal</span>
        <span>${esc(money(rec.subtotal, ccy))}</span>
      </div>
      ${
        rec.discount && rec.discount > 0
          ? `<div class="r-row bold"><span>${esc(rec.couponLabel || "Discount")}</span><span>-${esc(money(rec.discount, ccy))}</span></div>`
          : ""
      }
      ${
        rec.serviceCharge && rec.serviceCharge > 0
          ? `<div class="r-row"><span>Service${rec.serviceBps ? ` (${Math.round(rec.serviceBps / 100)}%)` : ""}</span><span>${esc(money(rec.serviceCharge, ccy))}</span></div>`
          : ""
      }
      ${
        rec.tax && rec.tax > 0
          ? `<div class="r-row"><span>${esc(rec.taxLabel || "Tax")}</span><span>${esc(money(rec.tax, ccy))}</span></div>`
          : ""
      }
      ${
        rec.tip && rec.tip > 0
          ? `<div class="r-row"><span>Tip</span><span>${esc(money(rec.tip, ccy))}</span></div>`
          : ""
      }
      <hr class="rule-solid" />
      <div class="r-total">
        <span>TOTAL</span>
        <span>${esc(money(rec.total, ccy))}</span>
      </div>
      ${
        rec.cashTendered && rec.cashTendered > 0
          ? `<div class="r-row" style="margin-top:1.5mm;"><span>Cash tendered</span><span>${esc(money(rec.cashTendered, ccy))}</span></div>
             <div class="r-row bold"><span>Change due</span><span>${esc(money(rec.cashChange ?? Math.max(0, rec.cashTendered - rec.total), ccy))}</span></div>`
          : ""
      }
      <div class="center bold" style="margin-top:2mm;">${esc(payText)}</div>
      ${couponHtml}
      <hr class="rule" />
      <div class="center bold">Thank you for dining with us!</div>
      ${rec.verifyUrl ? `<div class="center" style="font-size:9.5px;margin-top:1mm;word-break:break-all;">${esc(rec.verifyUrl)}</div>` : ""}
      <div class="cut-feed"></div>
    </div>
  </body>
</html>`;
}

// Serialized print queue so consecutive auto-prints never collide on the hidden iframe.
let printChain: Promise<void> = Promise.resolve();

function printHtmlDocument(html: string): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve();
  }
  const job = () =>
    new Promise<void>((resolve) => {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.opacity = "0";
      iframe.style.pointerEvents = "none";
      document.body.appendChild(iframe);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        setTimeout(() => {
          iframe.remove();
          resolve();
        }, 250);
      };

      const doc = iframe.contentWindow?.document;
      if (!doc) {
        cleanup();
        return;
      }
      doc.open();
      doc.write(html);
      doc.close();

      // Give layout a tick before invoking the thermal print dialog / kiosk silent print.
      setTimeout(() => {
        try {
          const win = iframe.contentWindow;
          if (!win) {
            cleanup();
            return;
          }
          win.addEventListener("afterprint", cleanup, { once: true });
          win.focus();
          win.print();
          // Fallback resolve for browsers that don't fire afterprint in headless/iframe contexts.
          setTimeout(cleanup, 1200);
        } catch {
          cleanup();
        }
      }, 120);
    });

  printChain = printChain.then(job, job);
  return printChain;
}

export async function printKitchenTicket(
  order: ThermalKitchenOrder,
  options?: {
    restaurantName?: string;
    paperWidth?: PaperWidth;
    reprint?: boolean;
    copies?: number;
  }
): Promise<void> {
  const totalCopies = options?.copies === 2 ? 2 : 1;
  for (let i = 1; i <= totalCopies; i++) {
    const html = buildKitchenTicketHtml(order, {
      ...options,
      copyIndex: i,
      totalCopies,
    });
    await printHtmlDocument(html);
  }
}

export async function printGuestReceipt(
  rec: ThermalReceipt,
  options?: { paperWidth?: PaperWidth }
): Promise<void> {
  const html = buildGuestReceiptHtml(rec, options);
  await printHtmlDocument(html);
}

export async function printTestTicket(
  restaurantName: string,
  paperWidth: PaperWidth = "80mm"
): Promise<void> {
  const sample: ThermalKitchenOrder = {
    id: "test-ticket",
    number: "TEST-001",
    tableLabel: "TABLE 4",
    guestName: "Sample Guest",
    status: "preparing",
    createdAt: new Date().toISOString(),
    lines: [
      {
        name: "Jollof Rice & Grilled Chicken",
        qty: 2,
        modifiers: [{ name: "Extra spicy" }, { name: "Fried plantain" }],
        notes: "No onions on one plate",
      },
      {
        name: "Sobolo Pitcher",
        qty: 1,
        modifiers: [{ name: "Chilled, light ginger" }],
      },
    ],
  };
  await printKitchenTicket(sample, { restaurantName, paperWidth, reprint: false, copies: 1 });
}
