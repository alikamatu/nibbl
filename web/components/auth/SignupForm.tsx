"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ConfirmPasswordField,
  Field,
  FormAlert,
  PasswordField,
  PasswordRules,
  Submit,
} from "@/components/auth/Fields";
import { Checkbox, Field as UField, Select } from "@/components/ui";
import { IconInfo } from "@/components/ui/icons";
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

const planOptions: Array<[string, string]> = [
  ["starter", "Starter — GH₵ 149/mo · 20 tables · 4 staff · 1 branch (1.5% fee)"],
  ["growth", "Growth — GH₵ 349/mo · 70 tables · 15 staff · 3 branches (1% fee)"],
  ["pro", "Pro — GH₵ 749/mo · 200 tables · 50 staff · 15 branches (0.75% fee)"],
];

type Form = {
  restaurantName: string;
  name: string;
  email: string;
  password: string;
  confirm: string;
  currency: string;
  plan: "starter" | "growth" | "pro";
  interval: "monthly" | "yearly";
  acceptTerms: boolean;
  newsletter: boolean;
};
type Errors = Partial<Record<keyof Form, string>>;

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function check(f: Form): Errors {
  const e: Errors = {};
  if (!f.restaurantName.trim()) e.restaurantName = "Add your restaurant's name.";
  if (!f.name.trim()) e.name = "Add your name.";
  if (!emailRe.test(f.email.trim())) e.email = "Enter an email like you@restaurant.com.";
  if (f.password.length < 8) e.password = "Use at least 8 characters.";
  if (f.confirm !== f.password) e.confirm = "The two passwords don't match.";
  if (!f.acceptTerms) e.acceptTerms = "Accept the terms to create your account.";
  return e;
}

export function SignupForm() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<Form>({
    restaurantName: "",
    name: "",
    email: "",
    password: "",
    confirm: "",
    currency: "GHS",
    plan: "starter",
    interval: "monthly",
    acceptTerms: false,
    newsletter: false,
  });
  const [errors, setErrors] = useState<Errors>({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const p = params.get("plan");
    const iv = params.get("interval");
    setForm((prev) => ({
      ...prev,
      plan: p === "growth" || p === "pro" || p === "starter" ? p : prev.plan,
      interval: iv === "yearly" || iv === "monthly" ? iv : prev.interval,
    }));
  }, []);

  const set =
    (k: "restaurantName" | "name" | "email" | "password" | "confirm") =>
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setForm((f) => ({ ...f, [k]: e.target.value }));
      if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
    };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const found = check(form);
    setErrors(found);
    if (Object.keys(found).length) {
      // Take the person to the first thing to fix.
      requestAnimationFrame(() =>
        formRef.current
          ?.querySelector<HTMLElement>("[aria-invalid='true'], [data-invalid='true'] input")
          ?.focus()
      );
      return;
    }
    setBusy(true);
    try {
      const { confirm: _confirm, ...input } = form;
      const res = await auth.signup({ ...input, email: input.email.trim() });
      if (res.devLink) sessionStorage.setItem("nibbl.devVerifyLink", res.devLink);
      sessionStorage.setItem("nibbl.verifySentAt", String(Date.now()));
      saveSession(res);
      router.push("/verify-email");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <p data-reveal className="label text-scan">
        Create your account
      </p>
      <h1 data-reveal className="auth-title" style={{ "--d": "80ms" } as React.CSSProperties}>
        Put your tables on Nibbl.
      </h1>
      <p data-reveal className="auth-lead" style={{ "--d": "160ms" } as React.CSSProperties}>
        Set up your restaurant in a few minutes. You&apos;ll confirm your email, then add your logo,
        hours and menu.
      </p>

      <form ref={formRef} onSubmit={submit} className="mt-8 grid gap-6" noValidate>
        <FormAlert>{err}</FormAlert>

        <fieldset className="auth-section">
          <legend className="auth-section-title mb-5">Your restaurant</legend>
          <Field
            label="Restaurant name"
            name="organization"
            autoComplete="organization"
            required
            maxLength={80}
            value={form.restaurantName}
            onChange={set("restaurantName")}
            placeholder="Olive & Oak"
            error={errors.restaurantName}
          />
          <UField label="Currency" hint="Prices and receipts use it. You can change it later.">
            <Select
              name="currency"
              value={form.currency}
              onChange={(v) => setForm((f) => ({ ...f, currency: v }))}
              options={currencies.map(([value, label]) => ({ value, label }))}
              sheetTitle="Currency"
            />
          </UField>
          <UField
            label="30-day free trial plan"
            hint="No card needed today. Switch or subscribe anytime in Settings → Billing."
          >
            <Select
              name="plan"
              value={form.plan}
              onChange={(v) =>
                setForm((f) => ({
                  ...f,
                  plan: v === "growth" || v === "pro" ? v : "starter",
                }))
              }
              options={planOptions.map(([value, label]) => ({ value, label }))}
              sheetTitle="Choose your trial plan"
            />
          </UField>
        </fieldset>

        <fieldset className="auth-section">
          <legend className="auth-section-title mb-5">About you</legend>
          <Field
            label="Your name"
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            value={form.name}
            onChange={set("name")}
            placeholder="Ama Mensah"
            error={errors.name}
          />
          <Field
            label="Work email"
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={254}
            value={form.email}
            onChange={set("email")}
            placeholder="you@restaurant.com"
            error={errors.email}
            hint="We'll send a link to confirm it."
          />
        </fieldset>

        <fieldset className="auth-section">
          <legend className="auth-section-title mb-5">Secure your account</legend>
          <div>
            <PasswordField
              label="Password"
              name="new-password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={72}
              value={form.password}
              onChange={set("password")}
              error={errors.password}
              showStrength
            />
            <PasswordRules value={form.password} email={form.email} />
          </div>
          <ConfirmPasswordField
            name="confirm-password"
            autoComplete="new-password"
            required
            maxLength={72}
            value={form.confirm}
            onChange={set("confirm")}
            against={form.password}
            error={errors.confirm}
          />
        </fieldset>

        <div className="grid gap-2">
          <div className="auth-consent" data-invalid={!!errors.acceptTerms}>
            <Checkbox
              name="accept-terms"
              checked={form.acceptTerms}
              aria-invalid={!!errors.acceptTerms}
              aria-describedby={errors.acceptTerms ? "terms-error" : undefined}
              onChange={(on) => {
                setForm((f) => ({ ...f, acceptTerms: on }));
                if (on) setErrors((x) => ({ ...x, acceptTerms: undefined }));
              }}
              label={
                <>
                  I agree to the{" "}
                  <Link href="/terms" target="_blank" rel="noopener">
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link href="/privacy" target="_blank" rel="noopener">
                    Privacy Policy
                  </Link>
                  .
                </>
              }
            />
            <Checkbox
              name="newsletter"
              checked={form.newsletter}
              onChange={(on) => setForm((f) => ({ ...f, newsletter: on }))}
              label="Send me product news and tips"
              description="About once a month. Unsubscribe any time."
            />
          </div>
          {errors.acceptTerms ? (
            <p id="terms-error" className="u-error" role="alert">
              {errors.acceptTerms}
            </p>
          ) : null}
        </div>

        <Submit busy={busy}>Start 30-day free trial</Submit>

        <p className="auth-note">
          <IconInfo size={16} />
          Your password is stored with a one-way hash. Nobody at Nibbl can read it.
        </p>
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
