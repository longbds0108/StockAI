import type { CSSProperties } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import { CATEGORIES, COLA, LOW_STOCK } from "@/lib/landing/sample";
import { getI18n } from "@/lib/i18n/server";
import { landingFormats } from "@/lib/landing/formats";
import { LINKS } from "@/lib/links";
import { WarehouseHero } from "./warehouse/WarehouseHero";

const delay = (ms: number) => ({ "--rise-delay": `${ms}ms` }) as CSSProperties;

export async function Hero() {
  const { t, language } = await getI18n();
  const f = await landingFormats();
  return (
    <section className="hero container-page relative pt-8 pb-10 text-center lg:pt-10 lg:pb-14 lg:text-left">
      <div className="hero__words">
        <p className="rise mb-6 inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-white py-1.5 pr-4 pl-1.5 text-left text-[12px] font-medium sm:text-[14px] lg:mb-8">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-deep text-white" aria-hidden>
            <Sparkles size={13} />
          </span>
          {t("landing.pill", { item: t(COLA.item), days: t("landing.days", { n: f.number(COLA.daysLeft) }) })}
        </p>
        <h1 className="rise mx-auto max-w-[18ch] text-[40px] leading-[1.05] font-bold tracking-[-0.04em] text-balance lg:mx-0 lg:text-[48px] xl:text-[60px] xl:leading-[1.02]" style={delay(60)}>
          {t("landing.heroTitle")}
        </h1>
        <p className="rise mx-auto mt-5 max-w-[34rem] text-balance text-[16px] leading-[1.6] text-body lg:mx-0 lg:max-w-[28rem] lg:mt-6 lg:text-[20px]" style={delay(120)}>
          {t("landing.heroText")}
        </p>
        <div className="rise mt-6 flex flex-wrap justify-center gap-3 lg:mt-8 lg:justify-start" style={delay(180)}>
          <a href={LINKS.getStarted} className="btn btn-primary">
            {t("landing.getStarted")}
            <ArrowRight size={17} strokeWidth={2} className="max-sm:hidden" aria-hidden />
          </a>
          <a href={LINKS.how} className="btn btn-dark">
            {t("landing.seeHow")}
          </a>
        </div>
      </div>

      <WarehouseHero
        text={{
          example: t("landing.warehouse.example"),
          inventory: t("landing.warehouse.inventory"),
          forecast: t("landing.warehouse.forecast"),
          revenue: t("landing.warehouse.revenue"),
          reorder: t("landing.warehouse.reorder"),
          categories: CATEGORIES.map((c) => t(c.name)),
          items: LOW_STOCK.map((x) => ({ name: t(x.item), left: t("landing.left", { n: x.onHand }) })),
        }}
        alt={t("landing.warehouse.alt")}
        picture={`/images/warehouse/hero-${language}.webp`}
      />
    </section>
  );
}
