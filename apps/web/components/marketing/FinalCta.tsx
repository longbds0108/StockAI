import { PHOTOS } from "@/lib/landing/photos";
import { getI18n } from "@/lib/i18n/server";
import { LINKS } from "@/lib/links";
import { Photo } from "./Photo";

export async function FinalCta() {
  const { t } = await getI18n();
  return (
    <section className="closing">
      <Photo photo={PHOTOS.full} alt={t("landing.altFull")} sizes="100vw" className="hero__photo" />
      <div className="hero__shade" aria-hidden />
      <div className="container-page relative">
        <h2 className="title max-w-[14ch] !text-white">{t("landing.ctaTitle")}</h2>
        <p className="mt-4 max-w-[24rem] text-[16px] leading-[1.6] text-white lg:max-w-[28rem] lg:text-[20px]">{t("landing.ctaText")}</p>
        <a href={LINKS.getStarted} className="btn btn-primary mt-6 lg:mt-8">
          {t("landing.getStarted")}
        </a>
      </div>
    </section>
  );
}
