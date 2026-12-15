"use client";

import { useGuest } from "@/components/guest/GuestFrame";
import { Badge } from "@/components/ui";
import { IconExternal } from "@/components/ui/icons";
import { DAY_SHORT, cleanHost, formatDayRange, openStatusNow, whatsappLink } from "@/lib/profile";

export function GuestFooter() {
  const { data } = useGuest();
  const r = data?.restaurant;
  const b = data?.branch;
  if (!r) return null;

  const branchHours = b?.hours && b.hours.length === 7 ? b.hours : [];
  const hours = branchHours.length ? branchHours : r.hours && r.hours.length === 7 ? r.hours : [];
  const tz = b?.timezone || r.timezone;
  const status = openStatusNow(hours, tz);
  const effectivePhone = b?.phone || r.phone;
  const effectiveWhatsApp = b?.whatsapp || r.whatsapp;
  const effectiveEmail = b?.email || r.contactEmail;
  const effectiveMaps = b?.mapsUrl || r.mapsUrl;
  const effectiveReview = b?.googleReviewUrl || r.googleReviewUrl;
  const effectiveAddress = [b?.address || r.address, b?.city, b?.landmark]
    .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
    .join(" · ");
  const wa = whatsappLink(effectiveWhatsApp);

  const links: Array<{ label: string; href: string }> = [];
  if (wa) links.push({ label: "WhatsApp", href: wa });
  if (r.socials?.instagram) links.push({ label: "Instagram", href: r.socials.instagram });
  if (r.socials?.facebook) links.push({ label: "Facebook", href: r.socials.facebook });
  if (r.socials?.tiktok) links.push({ label: "TikTok", href: r.socials.tiktok });
  if (r.socials?.x) links.push({ label: "X", href: r.socials.x });
  if (r.website) links.push({ label: cleanHost(r.website) || "Website", href: r.website });
  if (effectiveMaps) links.push({ label: "Google Maps", href: effectiveMaps });
  if (effectiveReview) links.push({ label: "Leave a review", href: effectiveReview });

  const hasContact = Boolean(effectiveAddress || effectivePhone || effectiveEmail);
  if (!hours.length && !links.length && !hasContact) return null;

  return (
    <footer
      className="mt-10 grid gap-5 pt-7"
      style={{ borderTop: "1px solid var(--guest-line, rgba(11,31,51,0.08))" }}
    >
      {hours.length > 0 ? (
        <section
          aria-label="Opening hours"
          className="rounded-[24px] p-5 shadow-[var(--ui-shadow-1)]"
          style={{ background: "var(--guest-card, #fff)" }}
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-heading text-[16px] font-bold tracking-tight">Opening hours</h2>
            {status ? (
              <Badge tone={status.isOpen ? "green" : "neutral"} dot>
                {status.label}
              </Badge>
            ) : null}
          </div>
          <dl className="mt-3.5 grid gap-1.5 text-[14px]">
            {hours.map((d) => {
              const isToday = status?.todayIndex === d.day;
              return (
                <div
                  key={d.day}
                  className={`flex items-center justify-between gap-4 rounded-[10px] px-2.5 py-1 ${
                    isToday ? "font-semibold" : "text-slate"
                  }`}
                  style={
                    isToday
                      ? {
                          background: "var(--brand-primary-soft, rgba(46,91,255,0.08))",
                          color: "var(--brand-primary-text, #2e5bff)",
                        }
                      : undefined
                  }
                >
                  <dt>{DAY_SHORT[d.day]}</dt>
                  <dd className="font-mono text-[13px]">{formatDayRange(d)}</dd>
                </div>
              );
            })}
          </dl>
        </section>
      ) : null}

      {links.length > 0 ? (
        <section aria-label="Links and socials" className="grid gap-2.5">
          <p className="label text-slate">Find us online</p>
          <div className="flex flex-wrap gap-2">
            {links.map((l) => (
              <a
                key={l.label + l.href}
                href={l.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold shadow-[var(--ui-shadow-1)] transition hover:text-scan"
                style={{
                  background: "var(--guest-card, #fff)",
                  color: "var(--guest-ink, #0b1f33)",
                }}
              >
                <span>{l.label}</span>
                <IconExternal size={14} className="text-slate" />
              </a>
            ))}
          </div>
        </section>
      ) : null}

      {hasContact ? (
        <section aria-label="Contact details" className="grid gap-1 text-[14px] text-slate">
          <p className="font-semibold" style={{ color: "var(--guest-ink, #0b1f33)" }}>
            {r.name}
            {b?.name && b.name.toLowerCase() !== r.name.toLowerCase() ? ` · ${b.name}` : ""}
          </p>
          {effectiveAddress ? <p>{effectiveAddress}</p> : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {effectivePhone ? (
              <a href={`tel:${effectivePhone.replace(/\s+/g, "")}`} className="hover:text-scan">
                {effectivePhone}
              </a>
            ) : null}
            {effectiveEmail ? (
              <a href={`mailto:${effectiveEmail}`} className="hover:text-scan">
                {effectiveEmail}
              </a>
            ) : null}
          </div>
        </section>
      ) : null}
    </footer>
  );
}
