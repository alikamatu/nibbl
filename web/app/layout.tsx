import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { UIProvider } from "@/components/ui/Toast";
import { site } from "@/lib/site";
import "./globals.css";
import "@/components/ui/ui.css";

// Self-hosted through next/font: hashed, long-cached files and size-matched fallbacks (no layout shift).
// Only the heading face is preloaded: the hero headline is what paints first.
const heading = localFont({
  src: [
    {
      path: "../public/fonts/PlusJakartaSans-VariableFont_wght.ttf",
      weight: "200 800",
      style: "normal",
    },
    {
      path: "../public/fonts/PlusJakartaSans-Italic-VariableFont_wght.ttf",
      weight: "200 800",
      style: "italic",
    },
  ],
  variable: "--font-heading",
  display: "swap",
  fallback: ["Inter", "system-ui", "sans-serif"],
});
const body = localFont({
  src: "../public/fonts/Inter-VariableFont_opsz,wght.ttf",
  weight: "100 900",
  variable: "--font-body",
  display: "swap",
  preload: false,
  fallback: ["system-ui", "-apple-system", "Segoe UI", "sans-serif"],
});
const mono = localFont({
  src: "../public/fonts/JetBrainsMono-VariableFont_wght.ttf",
  weight: "100 800",
  variable: "--font-mono",
  display: "swap",
  preload: false,
  fallback: ["ui-monospace", "SFMono-Regular", "monospace"],
});

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: `${site.name}: ${site.tagline}`, template: `%s · ${site.name}` },
  description: site.description,
  applicationName: site.name,
  keywords: [
    "QR menu",
    "restaurant QR code ordering",
    "table ordering system",
    "contactless menu",
    "restaurant loyalty",
    "restaurant CRM",
    "split the bill",
    "mobile money payments",
    "Paystack restaurant",
  ],
  category: "business",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: site.name,
    url: "/",
    title: `${site.name}: ${site.tagline}`,
    description: site.description,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: `${site.name}: ${site.tagline}`,
    description: site.description,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    apple: "/apple-touch-icon-180.png",
  },
  manifest: "/site.webmanifest",
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F6F8FB" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1F33" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${heading.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <UIProvider>{children}</UIProvider>
      </body>
    </html>
  );
}
