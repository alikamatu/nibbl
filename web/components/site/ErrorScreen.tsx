"use client";

import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useEffect } from "react";
import { Button, EmptyState } from "@/components/ui";
import { IconAlert } from "@/components/ui/icons";

/**
 * What people see when a page crashes: a plain explanation, a way to try
 * again, and a reference our support team can look up. The error goes to
 * Sentry when error reporting is on.
 */
export function ErrorScreen({
  error,
  reset,
  home = "/",
  homeLabel = "Go to the home page",
}: {
  error: Error & { digest?: string };
  reset: () => void;
  home?: string;
  homeLabel?: string;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  const ref = error.digest || "";
  return (
    <div className="mx-auto max-w-lg px-5 py-16">
      <EmptyState
        icon={<IconAlert size={26} />}
        title="Something went wrong on this page"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={reset}>Try again</Button>
            <Link className="u-btn u-btn-white" href={home}>
              {homeLabel}
            </Link>
          </div>
        }
      >
        It&apos;s not something you did. Try again, and if it keeps happening, contact support
        {ref ? (
          <>
            {" "}
            with reference <span className="font-mono">{ref}</span>
          </>
        ) : null}
        .
      </EmptyState>
    </div>
  );
}
