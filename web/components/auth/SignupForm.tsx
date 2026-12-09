"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormAlert, PasswordField, Submit } from "@/components/auth/Fields";
import { Field as UField, Select } from "@/components/ui";
import { auth, saveSession } from "@/lib/session";

const currencies: Array<[string, string]> = [
  ["GHS", "Ghanaian cedi (GHS)"],
  ["NGN", "Nigerian naira (NGN)"],
  ["KES", "Kenyan shilling (KES)"],
  ["ZAR", "South African rand (ZAR)"],
  ["XOF", "West African CFA franc (XOF)"],
  ["USD", "US dollar (USD)"],
  ["EUR", "Euro (EUR)"],
  ["GBP", "British pound (GBP)"],
];

export function SignupForm() {
  const router = useRouter();
  const [form, setForm] = useState({
    restaurantName: "",
    name: "",
    email: "",
    password: "",
    currency: "GHS",
  });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (form.password.length < 8) {
      setErr("Use a password of at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      saveSession(await auth.signup(form));
      router.push("/onboarding");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <p data-reveal className="label text-scan">
        Get started
      </p>
      <h1 data-reveal className="auth-title" style={{ "--d": "80ms" } as React.CSSProperties}>
        Put your tables on Nibbl.
      </h1>
      <p data-reveal className="auth-lead" style={{ "--d": "160ms" } as React.CSSProperties}>
        Create your restaurant in a minute. You&apos;ll start on Starter: menu, orders, tables,
        payments and receipts.
      </p>

      <form onSubmit={submit} className="mt-8 grid gap-5">
        <FormAlert>{err}</FormAlert>
        <Field
          label="Restaurant name"
          name="organization"
          autoComplete="organization"
          required
          maxLength={80}
          value={form.restaurantName}
          onChange={set("restaurantName")}
          placeholder="Olive & Oak"
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label="Your name"
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            value={form.name}
            onChange={set("name")}
            placeholder="Ama Mensah"
          />
          <UField label="Currency" hint="Prices and receipts use it.">
            <Select
              name="currency"
              value={form.currency}
              onChange={(v) => setForm((f) => ({ ...f, currency: v }))}
              options={currencies.map(([value, label]) => ({ value, label }))}
              sheetTitle="Currency"
            />
          </UField>
        </div>
        <Field
          label="Work email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          required
          value={form.email}
          onChange={set("email")}
          placeholder="you@restaurant.com"
        />
        <PasswordField
          label="Password"
          name="new-password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={72}
          value={form.password}
          onChange={set("password")}
          showStrength
        />
        <Submit busy={busy}>Create account</Submit>
      </form>

      <p className="mt-8 text-center text-[15px] text-slate">
        Already on Nibbl?{" "}
        <Link href="/login" className="font-semibold text-scan hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
