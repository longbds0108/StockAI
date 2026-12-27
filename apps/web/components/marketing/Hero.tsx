import type { CSSProperties } from "react";
import Image from "next/image";
import { ArrowRight, Sparkles } from "lucide-react";
import { COLA, TOMORROW } from "@/lib/landing/sample";
import { PHOTOS } from "@/lib/landing/photos";
import { getI18n } from "@/lib/i18n/server";
import { landingFormats } from "@/lib/landing/formats";
import { LINKS } from "@/lib/links";
import { ShelfTag } from "./ShelfTag";

const delay = (ms: number) => ({ "--rise-delay": `${ms}ms` }) as CSSProperties;

export async function Hero() {
  const { t } = await getI18n();
  const f = await landingFormats();
  const tomorrow = f.weekdayLong(TOMORROW);
  return (
    <section className="container-page relative pt-8 pb-10 text-center lg:pt-16 lg:pb-16">
      <p className="rise mx-auto mb-6 inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-white py-1.5 pr-4 pl-1.5 text-left text-[12px] font-medium sm:text-[14px] lg:mb-8">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-deep text-white" aria-hidden>
          <Sparkles size={13} />
        </span>
        {t("landing.pill", { item: t(COLA.item), days: t("landing.days", { n: f.number(COLA.daysLeft) }) })}
      </p>
      <h1 className="rise mx-auto max-w-[18ch] text-[40px] leading-[1.05] font-bold tracking-[-0.04em] text-balance lg:text-[72px] lg:leading-[1.02]" style={delay(60)}>
        {t("landing.heroTitle")}
      </h1>
      <p className="rise mx-auto mt-5 max-w-[34rem] text-balance text-[16px] leading-[1.6] text-body lg:mt-6 lg:text-[20px]" style={delay(120)}>
        {t("landing.heroText")}
      </p>
      <div className="rise mt-6 flex flex-wrap justify-center gap-3 lg:mt-8" style={delay(180)}>
        <a href={LINKS.getStarted} className="btn btn-primary">
          {t("landing.getStarted")}
          <ArrowRight size={17} strokeWidth={2} className="max-sm:hidden" aria-hidden />
        </a>
        <a href={LINKS.how} className="btn btn-dark">
          {t("landing.seeHow")}
        </a>
      </div>

      {/* the shop itself: beside the headline on a wide screen, below the buttons on a phone */}
      <div className="hero__photos">
        <figure className="hero__photo hero__photo--left">
          <Image {...PHOTOS.storeroom} alt={t("landing.altHero")} sizes="(min-width: 1280px) 230px, (min-width: 640px) 50vw, 60vw" preload className="h-full w-full object-cover object-[30%_0%]" />
          <ShelfTag text={t("landing.left", { n: COLA.onHand })} value={String(COLA.onHand)} className="top-[42%] left-[8%]" />
        </figure>
        <figure className="hero__photo hero__photo--right">
          <Image {...PHOTOS.eggs} alt={t("landing.altEggs")} sizes="(min-width: 1280px) 230px, (min-width: 640px) 50vw, 40vw" loading="eager" className="h-full w-full object-cover" />
          <ShelfTag text={t("landing.status.arriving", { day: tomorrow })} value={tomorrow} className="bottom-[14%] left-[8%] max-sm:hidden" />
        </figure>
      </div>
    </section>
  );
}
