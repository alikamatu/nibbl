"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

// The last resort when the root layout itself fails: no app styles load
// here, so it's plain on purpose.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "#F6F8FB",
          color: "#0B1F33",
          fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
        }}
      >
        <main style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 24, margin: "0 0 8px" }}>Nibbl isn&apos;t loading right now</h1>
          <p style={{ color: "#5B6B7F", lineHeight: 1.5, margin: "0 0 20px" }}>
            Try again in a moment. If it keeps happening, contact support
            {error.digest ? ` with reference ${error.digest}` : ""}.
          </p>
          <button
            onClick={reset}
            style={{
              background: "#2E5BFF",
              color: "#fff",
              border: 0,
              borderRadius: 999,
              padding: "12px 22px",
              fontSize: 16,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
