import type { Metadata } from "next";
import { StoreFrame } from "@/components/store/StoreFrame";

export const metadata: Metadata = {
  title: "Order online",
  description: "Order for pickup or delivery, and pay online.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <StoreFrame>{children}</StoreFrame>;
}
