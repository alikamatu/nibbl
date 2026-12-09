import type { Metadata } from "next";
import { pageMeta } from "@/lib/metadata";
import { SignupForm } from "@/components/auth/SignupForm";

export const metadata: Metadata = pageMeta({
  title: "Create your restaurant account",
  description:
    "Put your tables on Nibbl. Create a restaurant account to set up your QR menu, take orders and payments, and start building a customer list.",
  path: "/signup",
});

export default function SignupPage() {
  return <SignupForm />;
}
