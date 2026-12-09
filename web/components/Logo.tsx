export function Logo({
  variant = "light",
  className = "h-8 w-auto",
}: {
  variant?: "light" | "dark";
  className?: string;
}) {
  const src =
    variant === "dark"
      ? "/brand/nibbl-logo-horizontal-on-dark.svg"
      : "/brand/nibbl-logo-horizontal-fullcolour.svg";
  return <img src={src} alt="Nibbl" className={className} />;
}
