import { AgentSection } from "@/components/marketing/AgentSection";
import { DailyWork } from "@/components/marketing/DailyWork";
import { DashboardPreview } from "@/components/marketing/DashboardPreview";
import { FinalCta } from "@/components/marketing/FinalCta";
import { Footer } from "@/components/marketing/Footer";
import { Hero } from "@/components/marketing/Hero";
import { HeroBackground } from "@/components/marketing/HeroBackground";
import { Problem } from "@/components/marketing/Problem";
import { SiteNavbar } from "@/components/marketing/SiteNavbar";

export default function LandingPage() {
  return (
    <>
      <SiteNavbar />
      <main id="top" className="overflow-x-clip">
        <div className="relative">
          <HeroBackground />
          <Hero />
          <DashboardPreview />
        </div>
        <Problem />
        <AgentSection />
        <DailyWork />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
