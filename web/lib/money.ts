/** Turning typed amounts into minor units (pesewas, kobo, cents) and back. */

/** "15", "15.5" or "15,50" → 1550. Returns null if it isn't a valid amount. */
export function toMinor(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (s === "") return 0;
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** 1550 → "15.50"; 0 → "". */
export function fromMinor(n?: number | null): string {
  if (!n) return "";
  return (n / 100).toFixed(2);
}
