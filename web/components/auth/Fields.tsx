"use client";

import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { Alert, Button, Field as UField, Input, PasswordInput } from "@/components/ui";

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  label: string;
  hint?: ReactNode;
  error?: string;
  aside?: ReactNode;
};

/** A labelled text input from the UI kit, with the props the auth forms pass. */
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, hint, error, aside, id, ...rest },
  ref
) {
  return (
    <UField label={label} hint={hint} error={error} aside={aside} id={id}>
      <Input ref={ref} {...rest} />
    </UField>
  );
});

export function PasswordField({
  showStrength = false,
  label,
  hint,
  error,
  aside,
  id,
  ...rest
}: Omit<FieldProps, "type"> & { showStrength?: boolean }) {
  const value = typeof rest.value === "string" ? rest.value : "";
  return (
    <UField label={label} hint={hint} error={error} aside={aside} id={id}>
      <PasswordInput {...rest} />
      {showStrength ? <Strength value={value} /> : null}
    </UField>
  );
}

/** 0 empty · 1 too short · 2 okay · 3 good · 4 strong. Length matters most. */
export function passwordScore(pw: string) {
  if (!pw) return 0;
  if (pw.length < 8) return 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  return Math.min(4, 2 + (pw.length >= 12 ? 1 : 0) + (kinds >= 3 ? 1 : 0));
}

const labels = ["At least 8 characters", "Too short", "Okay", "Good", "Strong"];

function Strength({ value }: { value: string }) {
  const score = passwordScore(value);
  return (
    <div className="strength" aria-live="polite">
      <div className="strength-bars" data-score={score} aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      <span className="strength-label">{labels[score]}</span>
    </div>
  );
}

export function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" size="lg" block loading={busy} loadingText="One moment…">
      {children}
    </Button>
  );
}

export function FormAlert({
  children,
  tone = "error",
}: {
  children: ReactNode;
  tone?: "error" | "info";
}) {
  const empty = !children || (Array.isArray(children) && children.every((c) => !c));
  if (empty) return null;
  return <Alert tone={tone}>{children}</Alert>;
}
