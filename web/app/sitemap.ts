import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

const pages: Array<
  [path: string, priority: number, changeFrequency: "weekly" | "monthly" | "yearly"]
> = [
  ["/", 1, "weekly"],
  ["/pricing", 0.9, "monthly"],
  ["/about", 0.7, "monthly"],
  ["/signup", 0.6, "yearly"],
  ["/login", 0.3, "yearly"],
  ["/support", 0.4, "monthly"],
  ["/terms", 0.2, "yearly"],
  ["/privacy", 0.2, "yearly"],
  ["/forgot-password", 0.1, "yearly"],
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return pages.map(([path, priority, changeFrequency]) => ({
    url: absoluteUrl(path),
    lastModified,
    changeFrequency,
    priority,
  }));
}
