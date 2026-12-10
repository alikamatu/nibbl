import type { CSSProperties, ReactNode } from "react";
import { IconAlert, IconCheckCircle, IconInfo } from "./icons";

export type Tone = "error" | "success" | "info" | "warning";

const icons: Record<Tone, ReactNode> = {
  error: <IconAlert size={20} />,
  success: <IconCheckCircle size={20} />,
  info: <IconInfo size={20} />,
  warning: <IconAlert size={20} />,
};

/** An inline message. Errors are announced at once; the others politely. */
export function Alert({
  tone = "info",
  title,
  children,
  action,
  role,
  className = "",
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  role?: string;
  className?: string;
}) {
  if (!children && !title) return null;
  return (
    <div
      role={role ?? (tone === "error" ? "alert" : "status")}
      data-tone={tone}
      className={`u-alert ${className}`}
    >
      <span className="u-alert-icon">{icons[tone]}</span>
      <div className="u-alert-body">
        {title ? <strong className="u-alert-title">{title}</strong> : null}
        {children}
      </div>
      {action}
    </div>
  );
}

export type BadgeTone = "neutral" | "blue" | "lime" | "green" | "amber" | "red" | "dark";

export function Badge({
  tone = "neutral",
  dot,
  live,
  children,
  className = "",
}: {
  tone?: BadgeTone;
  dot?: boolean;
  live?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      data-tone={tone}
      className={`u-badge ${dot || live ? "u-badge-dot" : ""} ${live ? "u-badge-live" : ""} ${className}`}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
  className = "",
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`u-empty u-enter ${className}`}>
      {icon ? <span className="u-empty-icon">{icon}</span> : null}
      <p className="u-empty-title">{title}</p>
      {children ? <p>{children}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden="true" className={`u-skel block ${className}`} style={style} />;
}

/** A placeholder list while data loads, the same shape as the rows that replace it. */
export function SkeletonRows({ rows = 4, height = 72 }: { rows?: number; height?: number }) {
  return (
    <div className="grid gap-3" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="rounded-[24px]" style={{ height }} />
      ))}
    </div>
  );
}
