import type { Metadata } from "next";
import { pageMeta } from "@/lib/metadata";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = pageMeta({
  title: "Sign in",
  description:
    "Sign in to Nibbl to run live orders, tables, coupons and your customer list. For the restaurant team; guests never need a password.",
  path: "/login",
});

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
