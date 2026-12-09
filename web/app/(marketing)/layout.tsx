import { HomeMotion } from "@/components/home/HomeMotion";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteNav } from "@/components/site/SiteNav";
import "@/components/home/home.css";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="nb-home min-h-screen bg-paper text-midnight">
      <SiteNav />
      <main id="main">{children}</main>
      <SiteFooter />
      <HomeMotion />
    </div>
  );
}
