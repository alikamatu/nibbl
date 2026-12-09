import { faqs as all, type QA } from "@/lib/site";
import { v } from "@/components/home/Visuals";

/**
 * Questions as native <details>: answers are in the HTML for crawlers and answer
 * engines, work without JavaScript, and open with the keyboard.
 */
export function Faq({ items = all }: { items?: QA[] }) {
  return (
    <div className="faq">
      {items.map((f, i) => (
        <details
          key={f.q}
          data-reveal
          className="faq-item"
          style={v({ "--d": `${Math.min(i, 5) * 60}ms` })}
          open={i === 0}
        >
          <summary>
            <h3 className="faq-q">{f.q}</h3>
            <span className="faq-icon" aria-hidden="true" />
          </summary>
          <div className="faq-a">
            <p>{f.a}</p>
          </div>
        </details>
      ))}
    </div>
  );
}
