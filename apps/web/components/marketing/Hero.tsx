import { COLA } from "@/lib/landing/sample";
import { PHOTOS } from "@/lib/landing/photos";
import { getI18n } from "@/lib/i18n/server";
import { LINKS } from "@/lib/links";
import { Photo } from "./Photo";
import { ShelfTag } from "./ShelfTag";

export async function Hero() {
  const { t } = await getI18n();
  return (
    <section className="hero">
      <Photo photo={PHOTOS.hero} alt={t("landing.altHero")} sizes="100vw" preload className="hero__photo" />
      <div className="hero__shade" aria-hidden />
      <ShelfTag text={t("landing.left", { n: COLA.onHand })} value={String(COLA.onHand)} className="hero__tag" />
      <div className="container-page relative">
        <div className="hero__copy">
          <h1 className="text-[40px] leading-[1.05] font-bold tracking-[-0.03em] text-balance text-white lg:text-[72px] lg:leading-[1] lg:tracking-[-0.04em]">{t("landing.heroTitle")}</h1>
          <p className="mt-5 max-w-[26rem] text-[16px] leading-[1.55] text-white lg:mt-6 lg:max-w-[30rem] lg:text-[20px]">{t("landing.heroText")}</p>
          <div className="mt-6 flex flex-wrap gap-3 lg:mt-8">
            <a href={LINKS.getStarted} className="btn btn-primary">
              {t("landing.getStarted")}
            </a>
            <a href={LINKS.how} className="btn btn-ghost">
              {t("landing.seeHow")}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
