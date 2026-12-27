import { COLA } from "@/lib/landing/sample";
import { PHOTOS } from "@/lib/landing/photos";
import { getI18n } from "@/lib/i18n/server";
import { landingFormats } from "@/lib/landing/formats";
import { Photo } from "./Photo";
import { ShelfTag } from "./ShelfTag";

export async function Problem() {
  const { t } = await getI18n();
  const daysLeft = t("landing.days", { n: (await landingFormats()).number(COLA.daysLeft) });
  return (
    <section className="section container-page grid items-center gap-8 lg:grid-cols-[1.35fr_1fr] lg:gap-16">
      <div className="relative">
        <Photo photo={PHOTOS.empty} alt={t("landing.altEmpty")} sizes="(min-width: 1280px) 700px, (min-width: 1024px) 60vw, 100vw" className="aspect-[1000/732] w-full rounded-2xl object-cover lg:aspect-[1800/1426]" />
        <ShelfTag text={t("landing.runsOut", { days: daysLeft })} value={daysLeft} className="top-[34%] left-[8%]" />
      </div>
      <div>
        <h2 className="title">{t("landing.problemTitle")}</h2>
        <ul className="mt-6 space-y-4 text-[16px] leading-[1.6] text-muted lg:mt-8">
          {["landing.problem1", "landing.problem2", "landing.problem3"].map((k) => (
            <li key={k} className="border-l-2 border-primary pl-4">
              {t(k)}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
