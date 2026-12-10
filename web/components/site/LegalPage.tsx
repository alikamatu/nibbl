import Link from "next/link";
import "./legal.css";

export type LegalSection = { id: string; title: string; body: React.ReactNode };

/**
 * Long-form policy page: a contents list, then numbered sections.
 * The text is a starting point written for Nibbl's product. Have a lawyer in each
 * country you operate in review it before launch, and bump TERMS_VERSION (and the
 * API's TermsVersion) whenever the terms change in a way people must re-accept.
 */
export function LegalPage({
  label,
  title,
  updated,
  intro,
  sections,
}: {
  label: string;
  title: string;
  updated: string;
  intro: React.ReactNode;
  sections: LegalSection[];
}) {
  return (
    <article className="legal px-5 pb-24 pt-32 md:px-10 md:pt-44">
      <div className="mx-auto max-w-[1100px]">
        <p className="chip">
          <span className="chip-dot" aria-hidden="true" />
          {label}
        </p>
        <h1 className="legal-title mt-6">{title}</h1>
        <p className="legal-updated">Last updated {updated}</p>
        <div className="legal-intro">{intro}</div>

        <div className="legal-grid">
          <nav aria-label="On this page" className="legal-toc">
            <p className="legal-toc-title">On this page</p>
            <ol>
              {sections.map((s, i) => (
                <li key={s.id}>
                  <a href={`#${s.id}`}>
                    <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="legal-body">
            {sections.map((s, i) => (
              <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`}>
                <h2 id={`${s.id}-h`}>
                  <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                  {s.title}
                </h2>
                {s.body}
              </section>
            ))}
            <p className="legal-contact">
              Questions about this page? <Link href="/support">Contact us</Link>.
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}
