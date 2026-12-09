import type { Metadata } from "next";
import { pageMeta } from "@/lib/metadata";
import { ForgotForm } from "@/components/auth/ForgotForm";

export const metadata: Metadata = pageMeta({
  title: "Reset your password",
  description:
    "Forgot your Nibbl password? Enter your work email and we'll send a link to choose a new one.",
  path: "/forgot-password",
});

export default function ForgotPasswordPage() {
  return <ForgotForm />;
}
