const symbols: Record<string, string> = {
  GHS: "GH₵",
  NGN: "₦",
  USD: "$",
  EUR: "€",
  GBP: "£",
  CAD: "C$",
  AUD: "A$",
  ZAR: "R",
  KES: "KSh",
  INR: "₹",
  XOF: "CFA",
  XAF: "FCFA",
  JPY: "¥",
  CNY: "¥",
  CHF: "CHF",
};

/** Returns the display symbol for an ISO currency code. */
export function currencySymbol(currency = "GHS") {
  const code = (currency || "GHS").toUpperCase();
  return symbols[code] || code;
}

/** One formatter for every amount. Minor units in, symbol and two decimals out. */
export function money(cents: number | undefined | null, currency = "GHS") {
  const symbol = currencySymbol(currency);
  const n = cents ?? 0;
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${sign}${symbol} ${(abs / 100).toFixed(2)}`;
}

export function when(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080";
