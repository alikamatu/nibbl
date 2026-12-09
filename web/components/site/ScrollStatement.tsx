import { v } from "@/components/home/Visuals";

export type Segment = [text: string, tone?: "hl" | "blue"];

/** A large statement whose words light up as it scrolls through the viewport. */
export function ScrollStatement({
  segments,
  as: Tag = "p",
}: {
  segments: Segment[];
  as?: "p" | "h2";
}) {
  let i = 0;
  const words = segments.flatMap(([chunk, tone]) =>
    chunk.split(" ").map((w) => ({ w, tone: tone ?? "", i: i++ }))
  );
  return (
    <Tag data-progress="read" className="scrolltext" style={v({ "--n2": words.length + 4 })}>
      {words.map(({ w, tone, i }) => (
        <span key={i}>
          <span className={`sw ${tone}`} style={v({ "--i": i })}>
            {w}
          </span>{" "}
        </span>
      ))}
    </Tag>
  );
}
