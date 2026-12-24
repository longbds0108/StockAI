import { Navbar } from "@/components/marketing/Navbar";
import { HeroBackground } from "@/components/marketing/HeroBackground";
import { Hero } from "@/components/marketing/Hero";
import { DashboardCallouts, DashboardPreview } from "@/components/marketing/DashboardPreview";
import { TiltOnScroll } from "@/components/marketing/motion";
import { Businesses } from "@/components/marketing/Businesses";
import { WhyChoose } from "@/components/marketing/WhyChoose";
import { InventorySection } from "@/components/marketing/InventorySection";
import { AgentSection } from "@/components/marketing/AgentSection";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { Infrastructure } from "@/components/marketing/Infrastructure";
import { FinalCta } from "@/components/marketing/FinalCta";
import { Footer } from "@/components/marketing/Footer";

export default function LandingPage() {
  return (
    <>
      <Navbar />
      <main id="top" className="overflow-x-clip">
        {/* Hero + dashboard share one light field that runs behind the nav */}
        <div className="relative -mt-[72px] pt-[72px]">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[1040px] sm:h-[1180px] lg:h-[1240px]">
            <HeroBackground />
          </div>
          <div className="relative">
            <Hero />
            <section id="dashboard" className="container-page relative" aria-label="StockAI dashboard preview">
              <TiltOnScroll>
                <div className="tilt-target">
                  <DashboardPreview />
                </div>
              </TiltOnScroll>
              <DashboardCallouts />
            </section>
          </div>
        </div>

        <Businesses />
        <WhyChoose />
        <InventorySection />
        <AgentSection />
        <HowItWorks />
        <Infrastructure />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
