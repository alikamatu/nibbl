import { ogAlt, ogContentType, ogSize, renderOg } from "@/lib/og";
import { site } from "@/lib/site";

export const runtime = "nodejs";
export const alt = ogAlt;
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    eyebrow: site.line,
    title: site.tagline,
    subtitle: "QR ordering, payments and a customer relationship in one product.",
  });
}
