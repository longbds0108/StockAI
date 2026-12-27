import type { ReactNode } from "react";
import { COLA, DELIVERED, FRIDAY, HISTORY, ORDER, RECEIPT, sampleFormats, SUPPLIER_A } from "@/lib/landing/sample";
import { type Photo as Source, PHOTOS } from "@/lib/landing/photos";
import { getI18n } from "@/lib/i18n/server";
import { Photo } from "./Photo";
import { ShelfTag } from "./ShelfTag";

export async function DailyWork() {
  const { t, language } = await getI18n();
  const f = sampleFormats(language);
  return (
    <section className="section container-page">
      <h2 className="title mx-auto max-w-[22ch] text-center">{t("landing.dailyTitle")}</h2>
      <div className="mt-8 space-y-10 lg:mt-12 lg:space-y-24">
        <Job title={t("landing.countTitle")} text={t("landing.countText")} photo={PHOTOS.counting} alt={t("landing.altCount")} tag={<ShelfTag text={t("landing.left", { n: COLA.onHand })} value={String(COLA.onHand)} className="top-[22%] left-[8%]" />}>
          <h4 className="text-[14px] font-semibold">
            {t("landing.history")}
            <span className="block text-[12px] font-normal text-muted">{t(COLA.item)}</span>
          </h4>
          <ol className="mt-2 divide-y divide-line-soft text-[14px] tabular-nums">
            {HISTORY.map((m, i) => (
              <li key={i} className="grid grid-cols-[3rem_1fr_auto_2.5rem] gap-2 py-2.5 last:pb-0">
                <span className="text-muted">{f.weekday(m.date)}</span>
                <span>{t(`landing.move.${m.kind}`)}</span>
                <span className={m.kind === "received" ? "text-success-ink" : "text-muted"}>{m.kind === "count" ? "" : m.qty > 0 ? `+${m.qty}` : `−${-m.qty}`}</span>
                <span className="text-right font-semibold">{m.balance}</span>
              </li>
            ))}
          </ol>
        </Job>

        <Job flip title={t("landing.receiveTitle")} text={t("landing.receiveText")} photo={PHOTOS.delivery} alt={t("landing.altReceive")}>
          <div className="flex items-start justify-between gap-3">
            <h4 className="text-[14px] font-semibold">
              {DELIVERED.code}
              <span className="block text-[12px] font-normal text-muted">{t(DELIVERED.item)}</span>
            </h4>
            <span className="rounded-md bg-success-bg px-2 py-1 text-[12px] font-semibold text-success-ink">{t("landing.status.received", { n: RECEIPT.qty })}</span>
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3 text-[12px] text-muted">
            {[
              [t("landing.receive.ordered"), RECEIPT.qty],
              [t("landing.receive.arrived"), RECEIPT.qty],
              [t("landing.receive.stock"), RECEIPT.balance],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-col-reverse justify-end">
                <dt>{k}</dt>
                <dd className="text-[20px] font-semibold text-ink tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </Job>

        <Job title={t("landing.sendTitle")} text={t("landing.sendText")} photo={PHOTOS.trolley} alt={t("landing.altSend")}>
          <h4 className="text-[14px] font-semibold">
            {t("landing.zalo.title", { supplier: t(SUPPLIER_A.name) })}
            <span className="block text-[12px] font-normal text-muted">{t("landing.zalo.state")}</span>
          </h4>
          <p className="mt-3 rounded-xl rounded-bl-sm bg-blush px-4 py-3 text-[14px] leading-[1.6]">
            {t("landing.zalo.text", { code: ORDER.code, item: t(ORDER.item), packs: COLA.packs, size: COLA.packSize, units: COLA.units, total: f.money(SUPPLIER_A.total), day: f.weekdayLong(FRIDAY) })}
          </p>
        </Job>
      </div>
    </section>
  );
}

function Job({ title, text, photo, alt, tag, flip = false, children }: { title: string; text: string; photo: Source; alt: string; tag?: ReactNode; flip?: boolean; children: ReactNode }) {
  return (
    <article className="grid items-center gap-6 lg:grid-cols-2 lg:gap-16">
      <div className={`relative ${flip ? "lg:order-2" : ""}`}>
        <Photo photo={photo} alt={alt} sizes="(min-width: 1280px) 576px, (min-width: 1024px) 50vw, 100vw" className="aspect-[3/2] w-full rounded-2xl object-cover lg:aspect-[4/3]" />
        {tag}
      </div>
      <div>
        <h3 className="text-[20px] leading-[1.2] font-bold tracking-[-0.02em] lg:text-[32px]">{title}</h3>
        <p className="mt-2 max-w-[34rem] text-[16px] leading-[1.6] text-muted lg:mt-3">{text}</p>
        <div className="tile mt-4 lg:mt-6 lg:!p-6">{children}</div>
      </div>
    </article>
  );
}
