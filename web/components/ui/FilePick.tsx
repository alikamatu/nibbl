"use client";

import { useRef, type ReactNode } from "react";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./Button";

/** A file picker that looks like a button. The real input stays in the page for keyboard users. */
export function FilePick({
  onPick,
  onPickMany,
  multiple,
  accept,
  children,
  variant = "soft",
  size = "sm",
  label,
  disabled,
  leading,
}: {
  onPick?: (file: File) => void;
  onPickMany?: (files: File[]) => void;
  multiple?: boolean;
  accept?: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Accessible name when the visible text is not enough, like "Photo for Jollof rice". */
  label?: string;
  disabled?: boolean;
  leading?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <label
      className={`${buttonClass({ variant, size })} cursor-pointer has-[:focus-visible]:shadow-[0_0_0_2px_#2e5bff,0_0_0_6px_rgba(46,91,255,0.16)]`}
      aria-disabled={disabled || undefined}
    >
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        className="u-sr"
        aria-label={label}
        disabled={disabled}
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length) {
            if (onPickMany) onPickMany(list);
            else if (onPick) onPick(list[0]);
          }
          e.target.value = "";
        }}
      />
      {leading}
      <span>{children}</span>
    </label>
  );
}
