import { Suspense } from "react";
import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";
import { Skeleton } from "@/components/ui";

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto grid min-h-screen max-w-[580px] content-start gap-4 px-4 py-12">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-12 w-3/4" />
          <Skeleton className="h-64 rounded-[24px]" />
        </div>
      }
    >
      <OnboardingFlow />
    </Suspense>
  );
}
