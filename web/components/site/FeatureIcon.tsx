const paths: Record<string, JSX.Element> = {
  "live-orders": (
    <>
      <rect x="3" y="4" width="5" height="16" rx="2" />
      <rect x="10" y="4" width="5" height="10" rx="2" />
      <rect x="17" y="4" width="4" height="7" rx="2" />
    </>
  ),
  "shared-table": (
    <>
      <circle cx="8" cy="9" r="3" />
      <circle cx="16" cy="9" r="3" />
      <path d="M3 19c.6-2.8 2.6-4.5 5-4.5s4.4 1.7 5 4.5m-2-0c.6-2.8 2.6-4.5 5-4.5s4.4 1.7 5 4.5" />
    </>
  ),
  "the-usual": (
    <path d="M5 11V9a3 3 0 0 1 3-3h11m0 0-3-3m3 3-3 3M19 13v2a3 3 0 0 1-3 3H5m0 0 3 3m-3-3 3-3" />
  ),
  "quiet-hours": (
    <>
      <path d="M4 20V10m5 10V6m5 14v-6m5 6V9" />
    </>
  ),
  "private-word": (
    <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4 4v-4h0.5A2.5 2.5 0 0 1 4 13.5v-7Z" />
  ),
  "win-back": (
    <>
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
      <path d="M7 12h3m4 0h3" />
    </>
  ),
};

export function FeatureIcon({ id, className = "h-5 w-5" }: { id: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {paths[id]}
    </svg>
  );
}
