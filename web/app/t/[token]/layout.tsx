import type { Metadata } from "next";
import { GuestFrame } from "@/components/guest/GuestFrame";

export const metadata: Metadata = {
  title: "Menu",
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <GuestFrame>{children}</GuestFrame>;
}
