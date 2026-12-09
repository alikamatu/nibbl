import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const runtime = "nodejs";
export const alt = "About Nibbl: we build for the second visit.";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    eyebrow: "About",
    title: "We build for the second visit.",
    subtitle:
      "No app for guests, one live board for the team, and a relationship that grows with every order.",
  });
}
