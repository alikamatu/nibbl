"use client";

import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { IconAlert } from "./icons";

type FieldCtx = { id: string; describedBy?: string; invalid: boolean };
const Ctx = createContext<FieldCtx | null>(null);

/** Gives a control its id and the ids of its hint and error, so the label and messages are announced. */
export function useField(id?: string) {
  const ctx = useContext(Ctx);
  const auto = useId();
  return ctx ? { ...ctx, id: id || ctx.id } : { id: id || auto, invalid: false };
}

export type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  aside?: ReactNode;
  id?: string;
  className?: string;
  /** Hide the label visually (it is still read out). */
  srLabel?: boolean;
  children: ReactNode;
};

export function Field({
  label,
  hint,
  error,
  optional,
  aside,
  id,
  className = "",
  srLabel,
  children,
}: FieldProps) {
  const auto = useId();
  const fieldId = id || auto;
  const hintId = hint ? `${fieldId}-hint` : undefined;
  const errId = error ? `${fieldId}-err` : undefined;
  const describedBy = [errId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <Ctx.Provider value={{ id: fieldId, describedBy, invalid: !!error }}>
      <div className={`u-field ${className}`}>
        <div className={srLabel ? "u-sr" : "u-label-row"}>
          <label htmlFor={fieldId} className="u-label" id={`${fieldId}-label`}>
            {label}
            {optional ? <span className="u-label-opt">Optional</span> : null}
          </label>
          {aside}
        </div>
        {children}
        {error ? (
          <p id={errId} className="u-error">
            <IconAlert size={15} />
            {error}
          </p>
        ) : hint ? (
          <p id={hintId} className="u-hint">
            {hint}
          </p>
        ) : null}
      </div>
    </Ctx.Provider>
  );
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  start?: ReactNode;
  end?: ReactNode;
  /** Short text shown before the value, like a currency code. */
  prefix?: string;
  size?: "sm" | "md";
  soft?: boolean;
  invalid?: boolean;
  wrapClassName?: string;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    start,
    end,
    prefix,
    size = "md",
    soft,
    invalid,
    wrapClassName = "",
    className = "",
    id,
    disabled,
    ...rest
  },
  ref
) {
  const f = useField(id);
  const bad = invalid ?? f.invalid;
  return (
    <div
      className={`u-control ${size === "sm" ? "u-control-sm" : ""} ${soft ? "u-control-soft" : ""} ${wrapClassName}`}
      data-invalid={bad || undefined}
      data-disabled={disabled || undefined}
    >
      {start ? <span className="u-adorn u-adorn-start">{start}</span> : null}
      {prefix ? <span className="u-adorn u-adorn-text">{prefix}</span> : null}
      <input
        ref={ref}
        id={f.id}
        disabled={disabled}
        aria-invalid={bad || undefined}
        aria-describedby={f.describedBy}
        className={`u-input ${className}`}
        {...rest}
      />
      {end}
    </div>
  );
});

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  invalid?: boolean;
  /** Fixed height in px. Text scrolls inside, so the layout never jumps. */
  height?: number;
  showCount?: boolean;
};

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, height = 128, showCount, id, className = "", style, maxLength, value, ...rest },
  ref
) {
  const f = useField(id);
  const bad = invalid ?? f.invalid;
  const len = typeof value === "string" ? value.length : 0;
  return (
    <div className="u-control u-textarea-wrap" data-invalid={bad || undefined}>
      <textarea
        ref={ref}
        id={f.id}
        aria-invalid={bad || undefined}
        aria-describedby={f.describedBy}
        className={`u-textarea ${className}`}
        style={{ height, ...(showCount ? { paddingBottom: 30 } : null), ...style }}
        maxLength={maxLength}
        value={value}
        {...rest}
      />
      {showCount && maxLength ? (
        <span className="u-count" aria-hidden="true">
          {len}/{maxLength}
        </span>
      ) : null}
    </div>
  );
});

export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, "type" | "end">>(
  function PasswordInput(props, ref) {
    const [shown, setShown] = useState(false);
    return (
      <Input
        ref={ref}
        {...props}
        type={shown ? "text" : "password"}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        end={
          <button
            type="button"
            className="u-adorn-btn"
            onClick={() => setShown((s) => !s)}
            aria-label={shown ? "Hide password" : "Show password"}
            aria-pressed={shown}
          >
            {shown ? "Hide" : "Show"}
          </button>
        }
      />
    );
  }
);
