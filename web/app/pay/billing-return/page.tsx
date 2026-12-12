"use client";

import { useEffect, useState } from "react";
import { PlainPage } from "@/components/site/PlainPage";
import { Alert, Badge, LinkButton } from "@/components/ui";
import { IconCheck } from "@/components/ui/icons";
import { billingApi, type BillingOverview } from "@/lib/billing";
import { auth, readSession, saveSession } from "@/lib/session";

export default function BillingReturnPage() {
  const [state, setState] = useState<"verifying" | "success" | "failed">("verifying");
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [refCode, setRefCode] = useState("");
  const [returnTo, setReturnTo] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("reference") || params.get("trxref") || "";
    const isMock = params.get("mock") === "1";
    setRefCode(reference);
    try {
      const saved = sessionStorage.getItem("nibbl.billing.returnTo") || "";
      if (saved.startsWith("/onboarding")) {
        setReturnTo(saved);
        sessionStorage.removeItem("nibbl.billing.returnTo");
      }
    } catch {
      /* ignore */
    }

    if (!reference) {
      setErr("Missing Paystack subscription reference.");
      setState("failed");
      return;
    }

    let cancelled = false;
    let attempts = 0;

    async function verifyLoop() {
      attempts++;
      try {
        const res = await billingApi.verify(reference, isMock);
        if (cancelled) return;
        setOverview(res);
        try {
          const me = await auth.me();
          const existing = readSession();
          const token = localStorage.getItem("nibbl.staff.token") || "";
          if (token) {
            saveSession({
              token,
              staff: me.staff,
              restaurant: me.restaurant,
              branches: existing?.branches,
            });
          }
        } catch {
          /* ignore */
        }
        setState("success");
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : "Could not verify payment.";
        if (attempts < 8 && /waiting/i.test(msg)) {
          setTimeout(verifyLoop, 2500);
          return;
        }
        setErr(msg);
        setState("failed");
      }
    }

    void verifyLoop();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <PlainPage tone="mist">
      <div className="mx-auto max-w-md rounded-[28px] bg-white p-7 shadow-[0_1px_2px_rgba(11,31,51,0.04),0_30px_80px_-40px_rgba(11,31,51,0.35)]">
        {state === "verifying" ? (
          <div className="grid justify-items-center gap-4 py-6 text-center">
            <span
              aria-hidden="true"
              className="h-7 w-7 animate-spin rounded-full border-[3px] border-scan/20 border-t-scan"
            />
            <div>
              <p className="label text-scan">Confirming subscription</p>
              <h1 className="mt-2 font-heading text-2xl font-bold text-midnight">
                Verifying your payment with Paystack…
              </h1>
              <p className="mt-2 text-sm text-slate">
                Hang tight while we activate your plan and update your limits.
              </p>
            </div>
          </div>
        ) : state === "success" && overview ? (
          (() => {
            const matched = overview.invoices?.find((inv) => inv.reference === refCode);
            const isPack = matched?.kind === "message_pack";
            return (
              <div className="grid gap-5">
                <span className="u-check-badge" aria-hidden="true">
                  <IconCheck size={28} strokeWidth={2.4} />
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="label text-scan">
                      {isPack ? "Message credits added" : "Subscription active"}
                    </p>
                    <Badge tone="green" dot>
                      {isPack
                        ? `+${(matched?.messageCredits || 0).toLocaleString("en-US")} messages`
                        : overview.planName}
                    </Badge>
                  </div>
                  <h1 className="mt-2 font-heading text-[26px] font-bold leading-tight text-midnight">
                    {isPack
                      ? "Your extra messages are ready to send."
                      : `You're on ${overview.planName} (${overview.billingInterval}).`}
                  </h1>
                  <p className="mt-2 text-sm leading-6 text-slate">
                    {isPack ? (
                      <>
                        You now have{" "}
                        <strong className="text-midnight">
                          {overview.usage.messageCredits.toLocaleString("en-US")} total messages
                        </strong>{" "}
                        available (
                        {(overview.usage.extraMessageCredits || 0).toLocaleString("en-US")}{" "}
                        non-expiring extra credits).
                      </>
                    ) : (
                      <>
                        Your restaurant now covers up to{" "}
                        <strong className="text-midnight">{overview.usage.maxTables} tables</strong>
                        ,{" "}
                        <strong className="text-midnight">
                          {overview.usage.maxStaff} staff logins
                        </strong>
                        , and{" "}
                        <strong className="text-midnight">
                          {overview.usage.allowedBranches}{" "}
                          {overview.usage.allowedBranches === 1 ? "branch" : "branches"}
                        </strong>
                        .
                      </>
                    )}
                  </p>
                </div>
                <LinkButton
                  href={
                    returnTo
                      ? returnTo
                      : isPack
                        ? "/dashboard/campaigns"
                        : "/dashboard/settings#billing"
                  }
                  variant="primary"
                  size="lg"
                  block
                >
                  {returnTo
                    ? "Continue restaurant setup"
                    : isPack
                      ? "Back to Campaigns & Messages"
                      : "Back to Settings & Billing"}
                </LinkButton>
              </div>
            );
          })()
        ) : (
          <div className="grid gap-5">
            <Alert tone="error" title="Subscription payment not confirmed">
              {err || "We couldn't confirm that payment with Paystack."}
            </Alert>
            <LinkButton href="/dashboard/settings#billing" variant="dark" size="lg" block>
              Return to Billing
            </LinkButton>
          </div>
        )}
      </div>
    </PlainPage>
  );
}
