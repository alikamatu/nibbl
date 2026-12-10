import type { Metadata } from "next";
import { VerifyEmail } from "@/components/auth/VerifyEmail";

// A confirmation link is personal: keep it out of search results and referrers.
export const metadata: Metadata = {
  title: "Confirm your email",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function VerifyEmailPage({ searchParams }: { searchParams: { token?: string } }) {
  return <VerifyEmail token={typeof searchParams.token === "string" ? searchParams.token : ""} />;
}
