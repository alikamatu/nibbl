import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { site } from "@/lib/site";

export const ogSize = { width: 1200, height: 630 };
export const ogContentType = "image/png";

const fontDir = path.join(process.cwd(), "assets/og");
const fonts = Promise.all([
  readFile(path.join(fontDir, "PlusJakartaSans-800.ttf")),
  readFile(path.join(fontDir, "Inter-400.ttf")),
]);

const markCells = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 1],
  [0, 2],
  [1, 2],
  [2, 2],
];

/** The social card every page shares: brand mark, a big headline and one line underneath. */
export async function renderOg({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
}) {
  const [heading, body] = await fonts;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: "radial-gradient(circle at 85% 110%, #2E5BFF 0%, #0B1F33 55%)",
        color: "#fff",
        fontFamily: "Inter",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div style={{ display: "flex", position: "relative", width: 72, height: 72 }}>
            {markCells.map(([x, y]) => (
              <div
                key={`${x}${y}`}
                style={{
                  position: "absolute",
                  left: x * 26,
                  top: y * 26,
                  width: 20,
                  height: 20,
                  borderRadius: 6,
                  background: x === 1 && y === 1 ? "#C8F34D" : "#fff",
                }}
              />
            ))}
          </div>
          <div style={{ fontFamily: "Jakarta", fontSize: 56, letterSpacing: -2 }}>nibbl</div>
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 22,
            letterSpacing: 3,
            textTransform: "uppercase",
            color: "#C8F34D",
          }}
        >
          {eyebrow}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div
          style={{
            fontFamily: "Jakarta",
            fontSize: 92,
            lineHeight: 0.95,
            letterSpacing: -4,
            maxWidth: 980,
          }}
        >
          {title}
        </div>
        <div
          style={{ fontSize: 30, lineHeight: 1.35, color: "rgba(255,255,255,0.78)", maxWidth: 900 }}
        >
          {subtitle}
        </div>
      </div>
    </div>,
    {
      ...ogSize,
      fonts: [
        { name: "Jakarta", data: heading, weight: 800, style: "normal" },
        { name: "Inter", data: body, weight: 400, style: "normal" },
      ],
    }
  );
}

export const ogAlt = `${site.name}: ${site.tagline}`;
