import Link from "next/link";
import { forwardRef, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";

export type ButtonVariant =
  "primary" | "dark" | "soft" | "white" | "ghost" | "lime" | "danger" | "link";
export type ButtonSize = "sm" | "md" | "lg";

type Style = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  icon?: boolean;
  className?: string;
};

/** Class list for a button, for when the element has to be a Link or <a>. */
export function buttonClass({
  variant = "primary",
  size = "md",
  block,
  icon,
  className = "",
}: Style = {}) {
  return [
    "u-btn",
    `u-btn-${variant}`,
    size !== "md" ? `u-btn-${size}` : "",
    block ? "u-btn-block" : "",
    icon ? "u-btn-icon" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  Style & {
    loading?: boolean;
    loadingText?: string;
    leading?: ReactNode;
    trailing?: ReactNode;
  };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant,
    size,
    block,
    icon,
    className,
    loading = false,
    loadingText,
    leading,
    trailing,
    children,
    type = "button",
    disabled,
    ...rest
  },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass({ variant, size, block, icon, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="u-spinner" aria-hidden="true" /> : leading}
      {icon ? children : <span>{loading && loadingText ? loadingText : children}</span>}
      {!loading && trailing}
    </button>
  );
});

type LinkButtonProps = ComponentProps<typeof Link> &
  Style & { leading?: ReactNode; trailing?: ReactNode };

export function LinkButton({
  variant,
  size,
  block,
  icon,
  className,
  leading,
  trailing,
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <Link className={buttonClass({ variant, size, block, icon, className })} {...rest}>
      {leading}
      {icon ? children : <span>{children}</span>}
      {trailing}
    </Link>
  );
}
