"use client";

import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { Alert, Button, Field as UField, Input, PasswordInput } from "@/components/ui";
import { IconCheck } from "@/components/ui/icons";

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

/** Live checklist under a new password. The API applies the same rules and a common-password list. */
export function PasswordRules({ value, email }: { value: string; email?: string }) {
  const local = (email || "").split("@")[0].toLowerCase();
  const rules = [
    { ok: value.length >= 8, label: "At least 8 characters" },
    {
      ok: value.length > 0 && !(local.length >= 4 && value.toLowerCase().includes(local)),
      label: "Doesn't contain your email",
    },
    {
      ok: value.length >= 12 || passwordScore(value) >= 3,
      label: "12+ characters or a mix of types is best",
    },
  ];
  return (
    <ul className="auth-rules" aria-label="Password rules">
      {rules.map((r) => (
        <li key={r.label} className="auth-rule" data-ok={r.ok}>
          <span className="auth-rule-dot" aria-hidden="true">
            <IconCheck size={11} />
          </span>
          <span>
            {r.label}
            <span className="u-sr">{r.ok ? " (done)" : " (not yet)"}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** "Confirm password" with a live match message once both are typed. */
export function ConfirmPasswordField({
  against,
  ...rest
}: Omit<FieldProps, "type" | "label"> & { against: string; label?: string }) {
  const value = typeof rest.value === "string" ? rest.value : "";
  const state = value ? value === against : null;
  return (
    <UField label={rest.label || "Confirm password"} error={rest.error} id={rest.id}>
      <PasswordInput
        {...rest}
        invalid={
          rest.error || (state === false && value.length >= against.length) ? true : undefined
        }
      />
      {state !== null && !rest.error ? (
        <p className="auth-match" data-ok={state} aria-live="polite">
          {state ? (
            <>
              <IconCheck size={14} /> Passwords match
            </>
          ) : value.length >= against.length ? (
            "Passwords don't match yet"
          ) : null}
        </p>
      ) : null}
    </UField>
  );
}
