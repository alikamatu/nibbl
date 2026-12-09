import { Words, v } from "@/components/home/Visuals";

/** Top of an inner marketing page: label, big split headline, lead paragraph. */
export function PageHero({
  label,
  title,
  lead,
  children,
}: {
  label: string;
  title: string[];
  lead: string;
  children?: React.ReactNode;
}) {
  let start = 0;
  return (
    <section
      className="relative overflow-hidden px-5 pb-16 pt-36 md:px-10 md:pb-24 md:pt-48"
      aria-labelledby="page-title"
    >
      <div className="blobs" aria-hidden="true">
        <span className="blob b1" />
        <span className="blob b2" />
      </div>
      <div className="relative mx-auto max-w-[1320px]">
        <p data-reveal className="chip">
          <span className="chip-dot" aria-hidden="true" />
          {label}
        </p>
        <h1
          id="page-title"
          aria-label={title.join(" ")}
          data-reveal="split"
          className="split page-title mt-8"
        >
          {title.map((line, i) => {
            const el = (
              <span key={i}>
                <Words text={line} start={start} className={i === title.length - 1 ? "grad" : ""} />
                {i < title.length - 1 ? <br /> : null}
              </span>
            );
            start += line.split(" ").length;
            return el;
          })}
        </h1>
        <p
          data-reveal
          className="mt-8 max-w-2xl text-[clamp(1.1rem,1.5vw,1.45rem)] leading-[1.55] text-slate md:mt-10"
          style={v({ "--d": "500ms" })}
        >
          {lead}
        </p>
        {children}
      </div>
    </section>
  );
}
