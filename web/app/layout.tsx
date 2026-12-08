import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nibbl — The menu that brings them back.",
  description: "Guests scan, order, pay or call a waiter. Every visit builds a relationship you can follow up on.",
  icons: { icon: [{ url: "/favicon.svg", type: "image/svg+xml" }, { url: "/favicon.ico" }], apple: "/apple-touch-icon-180.png" },
  manifest: "/site.webmanifest",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
