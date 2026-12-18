"use client";

import { ErrorScreen } from "@/components/site/ErrorScreen";

// Shown inside the dashboard, so the menu stays usable.
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorScreen error={error} reset={reset} home="/dashboard" homeLabel="Back to orders" />;
}
