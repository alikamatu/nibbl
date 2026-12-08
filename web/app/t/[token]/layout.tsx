"use client";

import { GuestFrame } from "@/components/guest/GuestFrame";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <GuestFrame>{children}</GuestFrame>;
}
