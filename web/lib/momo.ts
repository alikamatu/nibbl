import type { ThermalKitchenOrder, ThermalReceipt } from "./thermalPrint";

export type MoMoProvider = "mtn" | "vod" | "atl";

export const MOMO_PROVIDERS: {
  id: MoMoProvider;
  label: string;
  short: string;
  prefixes: string[];
}[] = [
  {
    id: "mtn",
    label: "MTN MoMo",
    short: "MTN",
    prefixes: ["024", "025", "053", "054", "055", "059"],
  },
  {
    id: "vod",
    label: "Telecel Cash",
    short: "Telecel",
    prefixes: ["020", "050"],
  },
  {
    id: "atl",
    label: "ATMoney",
    short: "ATMoney",
    prefixes: ["026", "027", "056", "057"],
  },
];

export type MoMoPromptResult = {
  order: ThermalKitchenOrder & {
    total: number;
    paymentStatus?: string;
    guestPhone?: string;
    cashTendered?: number;
    cashChange?: number;
  };
  receipt?: ThermalReceipt | null;
  reference: string;
  chargeStatus: "pay_offline" | "send_otp" | "success" | "pending" | "failed" | string;
  displayText: string;
  phone: string;
  provider: string;
  paystackMode: "live" | "test" | "mock" | string;
  canSimulate: boolean;
};

export function normalizeMoMoDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("233") && digits.length >= 12) {
    return "0" + digits.slice(3, 12);
  }
  return digits.slice(0, 10);
}

export function detectMoMoProvider(raw: string): MoMoProvider | "" {
  const d = normalizeMoMoDigits(raw);
  if (d.length < 3) return "";
  const p = d.slice(0, 3);
  for (const net of MOMO_PROVIDERS) {
    if (net.prefixes.includes(p)) return net.id;
  }
  return "";
}

export function providerLabel(code?: string): string {
  return MOMO_PROVIDERS.find((p) => p.id === code)?.label || (code || "MoMo").toUpperCase();
}
