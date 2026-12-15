import type { BadgeTone } from "@/components/ui";
import type { Order } from "@/components/dash/OrderCard";

export type FloorState = "free" | "occupied" | "calling" | "unpaid";

export type FloorTableModel = {
  id: string;
  branchId: string;
  label: string;
  token: string;
  seats: number;
  status: string;
  floorX?: number;
  floorY?: number;
  zone?: string;
  shape?: "round" | "square" | "rect" | string;
};

export type FloorCall = {
  id: string;
  tableId: string;
  tableLabel: string;
  reason: string;
  status: string;
  createdAt: string;
};

export type FloorOrder = Order & {
  tableId?: string;
  channel?: string;
  guestPhone?: string;
  mergedFromTables?: string[];
};

export type FloorTable = {
  table: FloorTableModel;
  state: FloorState;
  orders: FloorOrder[];
  calls: FloorCall[];
  unpaidTotal: number;
  activeCount: number;
  guestName?: string;
};

export type FloorSnapshot = {
  tables: FloorTable[];
  walkInOrders: FloorOrder[];
  counts: {
    total: number;
    free: number;
    occupied: number;
    calling: number;
    unpaid: number;
    walkIn: number;
  };
  currency: string;
  todaySales?: number;
  todayOrders?: number;
  todayTips?: number;
};

export const FLOOR_STATE_META: Record<
  FloorState,
  { label: string; tone: BadgeTone; hint: string }
> = {
  free: { label: "Free", tone: "neutral", hint: "Ready to seat" },
  occupied: { label: "Occupied", tone: "blue", hint: "Order in progress" },
  unpaid: { label: "Unpaid", tone: "amber", hint: "Bill still open" },
  calling: { label: "Calling waiter", tone: "red", hint: "Needs staff now" },
};

export const CALL_REASON_LABEL: Record<string, string> = {
  water: "Water",
  bill: "Bill requested",
  help: "Needs help",
};
