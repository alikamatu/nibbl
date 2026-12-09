import type { Metadata } from "next";
import { ResetForm } from "@/components/auth/ResetForm";

// A reset link is personal: keep it out of search results and don't leak it in the referrer.
export const metadata: Metadata = {
  title: "Choose a new password",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ResetPasswordPage({ searchParams }: { searchParams: { token?: string } }) {
  return <ResetForm token={typeof searchParams.token === "string" ? searchParams.token : ""} />;
}
