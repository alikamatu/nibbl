import type { Metadata } from "next";
import { site } from "@/lib/site";

/**
 * Full metadata for one page. Next replaces nested objects like openGraph and twitter
 * instead of merging them with the layout's, so each page sets them in full here.
 */
export function pageMeta({
  title,
  description,
  path,
  shareTitle,
  absoluteTitle = false,
}: {
  title: string;
  description: string;
  path: string;
  shareTitle?: string;
  absoluteTitle?: boolean;
}): Metadata {
  const share = shareTitle ?? `${title} · ${site.name}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: site.name,
      locale: "en_US",
      url: path,
      title: share,
      description,
    },
    twitter: { card: "summary_large_image", title: share, description },
  };
}
