/* eslint-disable @typescript-eslint/no-require-imports */
const path = require("path");
const { withSentryConfig } = require("@sentry/nextjs");

/** @type {import('next').NextConfig} */

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  {
    key: "Permissions-Policy",
    // Location stays on for this site only: delivery addresses and branch pins use it.
    value: "camera=(), microphone=(), geolocation=(self), interest-cohort=()",
  },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
];

const nextConfig = {
  reactStrictMode: true,
  // A self-contained server for the Docker image (see web/Dockerfile).
  output: "standalone",
  experimental: {
    // The app lives in a pnpm workspace: trace files from the repo root.
    outputFileTracingRoot: path.join(__dirname, ".."),
    // Loads instrumentation.ts (server-side error reporting).
    instrumentationHook: true,
  },
  poweredByHeader: false,
  compress: true,
  images: { unoptimized: true },
  devIndicators: {
    buildActivity: false,
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Brand assets, menu photos and fonts never change in place: cache them for a long time.
      {
        source: "/:dir(brand|menu|fonts)/:file*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=86400" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: "/sign-in", destination: "/login", permanent: true },
      { source: "/register", destination: "/signup", permanent: true },
      { source: "/sign-up", destination: "/signup", permanent: true },
      { source: "/plans", destination: "/pricing", permanent: true },
    ];
  },
};

// Sentry wraps the build only when a DSN is set. Source maps upload only
// with SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT.
module.exports = process.env.NEXT_PUBLIC_SENTRY_DSN
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: true,
      telemetry: false,
      disableLogger: true,
      hideSourceMaps: true,
      sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
    })
  : nextConfig;
