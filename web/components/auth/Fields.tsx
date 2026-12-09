"use client";

import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from "react";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: ReactNode;
  error?: string;
  aside?: ReactNode;
};

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, aside, id, className = "", ...rest }, ref) {
  const auto = useId();
  const inputId = id || auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errId = error ? `${inputId}-error` : undefined;
  return (
    <div className="field">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={inputId} className="field-label">{label}</label>
        {aside}
      </div>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errId].filter(Boolean).join(" ") || undefined}
        className={`field-input ${className}`}
        {...rest}
      />
      {hint && !error ? <p id={hintId} className="field-hint">{hint}</p> : null}
      {error ? <p id={errId} className="field-error">{error}</p> : null}
    </div>
  );
});

export function PasswordField({ showStrength = false, ...props }: Omit<FieldProps, "type"> & { showStrength?: boolean }) {
  const [shown, setShown] = useState(false);
  const value = typeof props.value === "string" ? props.value : "";
  return (
    <div className="relative">
      <Field {...props} type={shown ? "text" : "password"} className="!pr-24" spellCheck={false} autoCapitalize="none" />
      <button
        type="button"
        className="reveal-btn"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? "Hide password" : "Show password"}
        aria-pressed={shown}
      >
        {shown ? "Hide" : "Show"}
      </button>
      {showStrength ? <Strength value={value} /> : null}
    </div>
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
    <button type="submit" className="pill pill-blue pill-lg w-full" disabled={busy} aria-busy={busy}>
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      <span>{busy ? "One moment…" : children}</span>
    </button>
  );
}

export function FormAlert({ children, tone = "error" }: { children: ReactNode; tone?: "error" | "info" }) {
  if (!children) return null;
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`form-alert ${tone === "error" ? "form-alert-error" : "form-alert-info"}`}>
      {children}
    </div>
  );
}
