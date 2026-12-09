import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

// Guest tables, receipts, coupons and the dashboard are personal or private: keep crawlers out.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/dashboard",
          "/t/",
          "/r/",
          "/c/",
          "/verify/",
          "/receipts",
          "/pay/",
          "/unsubscribe/",
          "/reset-password",
        ],
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
    host: absoluteUrl("/"),
  };
}
