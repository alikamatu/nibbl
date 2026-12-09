import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const runtime = "nodejs";
export const alt = "Nibbl pricing: Starter, Growth and Pro.";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    eyebrow: "Pricing",
    title: "Plans that grow with your tables.",
    subtitle: "Starter, Growth and Pro. Menu, orders and payments on every plan.",
  });
}
