import { AgentSection } from "@/components/marketing/AgentSection";
import { DailyWork } from "@/components/marketing/DailyWork";
import { DashboardPreview } from "@/components/marketing/DashboardPreview";
import { FinalCta } from "@/components/marketing/FinalCta";
import { Footer } from "@/components/marketing/Footer";
import { Hero } from "@/components/marketing/Hero";
import { HeroBackground } from "@/components/marketing/HeroBackground";
import { Navbar } from "@/components/marketing/Navbar";
import { Problem } from "@/components/marketing/Problem";
import { getI18n } from "@/lib/i18n/server";

export default async function LandingPage() {
  const { t, language } = await getI18n();
  return (
    <>
      <Navbar
        language={language}
        labels={{
          home: t("landing.home"),
          nav: t("landing.nav"),
          openMenu: t("landing.openMenu"),
          closeMenu: t("landing.closeMenu"),
          product: t("landing.product"),
          how: t("landing.how"),
          logIn: t("landing.logIn"),
          getStarted: t("landing.getStarted"),
          language: t("region.language"),
        }}
      />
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
