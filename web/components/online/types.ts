import type { LatLng } from "@/lib/geo";

export type FeeBand = { upToKm: number; fee: number; minOrder: number; etaMinutes: number };

export type BranchStatus = {
  accepting: boolean;
  reason?: string;
  delivers: boolean;
  maxKm?: number;
  state: { open: boolean; alwaysOpen: boolean; closesAt?: string; opensAt?: string };
};

export type OnlineBranch = {
  id: string;
  name: string;
  address: string;
  location?: LatLng | null;
  delivery: { enabled: boolean; bands: FeeBand[] };
  status: BranchStatus;
};

export type OnlineSettings = {
  enabled: boolean;
  pickup: boolean;
  delivery: boolean;
  prepMinutes: number;
  minOrder: number;
  maxActiveOrders: number;
  allowLater: boolean;
  paused: boolean;
  pausedUntil?: string;
  instructions?: string;
  roadFactor: number;
};

export type OnlineSettingsView = {
  settings: OnlineSettings;
  link: string;
  deliveryAllowed: boolean;
  plan: string;
  currency: string;
  hasPayouts: boolean;
  hasHours: boolean;
  addressSearch: boolean;
  branches: OnlineBranch[];
};
