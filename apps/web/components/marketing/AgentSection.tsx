import { COLA, COLA_WEEK, FORECAST, ORDER, sampleFormats, SUPPLIER_A, SUPPLIER_B, TODAY } from "@/lib/landing/sample";
import { getI18n } from "@/lib/i18n/server";
import { AgentStory } from "./AgentStory";

/** Coca-Cola from a low shelf to an order that waits for approval. Drawn on the server; only the scrolling runs in the browser. */
export async function AgentSection() {
  const { t, language } = await getI18n();
  const f = sampleFormats(language);
  const steps = [
    { name: t("landing.detect"), title: t("landing.detectTitle"), text: t("landing.detectText", { perDay: COLA.perDay, onHand: COLA.onHand, days: f.number(COLA.daysLeft) }), visual: <Detect /> },
    { name: t("landing.calculate"), title: t("landing.calculateTitle"), text: t("landing.calculateText"), visual: <Calculate /> },
    { name: t("landing.compare"), title: t("landing.compareTitle"), text: t("landing.compareText"), visual: <Compare /> },
    { name: t("landing.approve"), title: t("landing.approveTitle"), text: t("landing.approveText"), visual: <Approve /> },
  ].map((s, i, all) => ({ ...s, count: t("landing.step", { n: i + 1, total: all.length }) }));
  return (
    <section className="section container-page" id="how-it-works">
      <h2 className="title mx-auto max-w-[22ch] text-center">{t("landing.flowTitle")}</h2>
      <p className="mx-auto mt-4 max-w-[36rem] text-center text-[16px] leading-[1.6] text-muted lg:text-[20px]">{t("landing.flowText")}</p>
      <AgentStory steps={steps} />
    </section>
  );
}

async function Detect() {
  const { t, language } = await getI18n();
  const f = sampleFormats(language);
  const top = Math.max(...COLA_WEEK.map((d) => d.stock));
  const height = (stock: number) => `${(stock / top) * 88}%`; // the rest is room for the figure on top
  return (
    <figure>
      <figcaption className="text-[14px] font-semibold">
        {t(COLA.item)}
        <span className="block text-[12px] font-normal text-muted">{t("landing.risk.stock")}</span>
      </figcaption>
      <div className="relative mt-6 h-[180px] lg:h-[260px]" role="img" aria-label={t("landing.risk.chart", { reorder: COLA.reorderPoint })}>
        <div className="absolute inset-x-0 border-t border-dashed border-primary-deep" style={{ bottom: height(COLA.reorderPoint) }}>
          <span className="absolute right-0 bottom-1 text-[12px] font-medium text-primary-deep">{t("landing.risk.reorder", { n: COLA.reorderPoint })}</span>
        </div>
        <ol className="grid h-full grid-cols-6 items-end gap-2 sm:gap-3">
          {COLA_WEEK.map((d) => (
            <li key={d.date} className="relative flex h-full flex-col justify-end text-center">
              <span className="text-[14px] font-semibold tabular-nums">{d.stock}</span>
              <span
                className={`mt-1 block rounded-t-[4px] ${d.expected ? "border border-b-0 border-dashed border-primary-deep bg-blush" : d.stock < COLA.reorderPoint ? "bg-primary" : "bg-primary-soft"}`}
                style={{ height: height(d.stock) }}
              />
            </li>
          ))}
        </ol>
      </div>
      <ol className="grid grid-cols-6 gap-2 border-t border-line pt-2 text-center text-[12px] text-muted sm:gap-3" aria-hidden>
        {COLA_WEEK.map((d) => (
          <li key={d.date} className={d.date === TODAY || d.stock === 0 ? "font-semibold text-ink" : ""}>
            {f.weekday(d.date)}
            {(d.date === TODAY || d.stock === 0) && <span className="block leading-tight">{t(d.stock === 0 ? "landing.risk.empty" : "landing.risk.today")}</span>}
          </li>
        ))}
      </ol>
    </figure>
  );
}

async function Calculate() {
  const { t } = await getI18n();
  const cover = COLA.leadDays + COLA.reviewDays;
  const rows = [
    [t("landing.math.sells"), String(COLA.perDay)],
    [t("landing.math.cover"), t("landing.math.coverValue", { lead: COLA.leadDays, review: COLA.reviewDays })],
    [t("landing.math.safety"), String(COLA.safety)],
    [t("landing.math.target"), `${COLA.perDay} × ${cover} + ${COLA.safety} = ${COLA.target}`],
    [t("landing.math.gap"), `${COLA.target} − ${COLA.onHand} = ${COLA.gap}`],
  ];
  return (
    <div>
      <p className="text-[14px] font-semibold">{t(COLA.item)}</p>
      <dl className="mt-3 divide-y divide-line-soft border-y border-line-soft text-[14px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 py-3">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right font-medium whitespace-nowrap tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex items-center justify-between gap-4 rounded-2xl bg-primary-deep px-5 py-4 text-white">
        <p className="text-[14px]">
          {t("landing.math.round", { n: COLA.packSize })}
          <span className="block text-[16px] font-semibold">{t("landing.packs", { n: COLA.packs })}</span>
        </p>
        <p className="text-[32px] leading-none whitespace-nowrap font-bold tracking-[-0.03em] lg:text-[48px]">{t("landing.units", { n: COLA.units })}</p>
      </div>
    </div>
  );
}

async function Compare() {
  const { t, language } = await getI18n();
  const f = sampleFormats(language);
  const arrives = (days: number) => FORECAST[days - 1]!.date;
  const days = [TODAY, ...FORECAST.slice(0, 3).map((d) => d.date)];
  const emptyOn = COLA_WEEK.find((d) => d.stock === 0)!.date;
  return (
    <div className="space-y-4">
      {[SUPPLIER_A, SUPPLIER_B].map((s) => {
        const inTime = s.days < COLA.daysLeft;
        return (
          <div key={s.name} className={`rounded-xl p-4 ${inTime ? "ring-2 ring-primary" : "ring-1 ring-line"}`}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[16px] font-semibold">{t(s.name)}</p>
              {inTime && <span className="rounded-md bg-blush px-2 py-1 text-[12px] font-semibold text-primary-deep">{t("landing.cmp.pick")}</span>}
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-4 text-[14px]">
              <div>
                <dt className="text-[12px] text-muted">{t("landing.cmp.cost")}</dt>
                <dd className="font-semibold tabular-nums">{f.money(s.total)}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-muted">{t("landing.cmp.arrives", { day: f.weekdayLong(arrives(s.days)) })}</dt>
                <dd className={`font-semibold ${inTime ? "text-success-ink" : "text-primary-deep"}`}>{t(inTime ? "landing.cmp.inTime" : "landing.cmp.late")}</dd>
              </div>
            </dl>
          </div>
        );
      })}
      <ol className="grid grid-cols-4 border-t-2 border-line text-[12px] text-muted">
        {days.map((d) => {
          const mark = d === arrives(SUPPLIER_A.days) ? t(SUPPLIER_A.name) : d === emptyOn ? t("landing.cmp.empty") : d === arrives(SUPPLIER_B.days) ? t(SUPPLIER_B.name) : t("landing.risk.today");
          return (
            <li key={d} className="relative pt-3 pr-1">
              <span className={`absolute -top-[7px] left-0 h-3 w-3 rounded-full border-2 border-white ${d === emptyOn ? "bg-ink" : d === TODAY ? "bg-muted" : "bg-primary"}`} aria-hidden />
              <span className="font-semibold text-ink">{f.weekday(d)}</span>
              <span className="block leading-tight">{mark}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

async function Approve() {
  const { t, language } = await getI18n();
  const f = sampleFormats(language);
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[16px] font-semibold">
          {ORDER.code}
          <span className="block text-[14px] font-normal text-muted">{t(SUPPLIER_A.name)}</span>
        </p>
        <span className="rounded-md bg-warning-bg px-2 py-1 text-[12px] font-semibold text-warning-ink">{t("landing.status.approval")}</span>
      </div>
      <dl className="mt-5 divide-y divide-line-soft border-y border-line-soft text-[14px]">
        <Row k={t(ORDER.item)} v={t("landing.order.goods", { packs: COLA.packs, price: f.money(SUPPLIER_A.packPrice) })} />
        <Row k={t("landing.order.shipping")} v={f.money(SUPPLIER_A.shipping)} />
      </dl>
      <p className="mt-4 flex items-baseline justify-between gap-4">
        <span className="text-[14px] font-semibold">{t("landing.order.total")}</span>
        <span className="text-[32px] leading-none font-bold tracking-[-0.03em] tabular-nums">{f.money(SUPPLIER_A.total)}</span>
      </p>
      <p className="mt-5 rounded-lg bg-surface px-4 py-3 text-[14px] text-muted">{t("landing.order.not")}</p>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="flex items-baseline justify-between gap-4 py-3">
    <dt className="text-muted">{k}</dt>
    <dd className="text-right font-medium tabular-nums">{v}</dd>
  </div>
);
