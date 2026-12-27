import { COLA, FORECAST, FORECAST_TOTAL, FRIDAY, LOW_STOCK, OPEN_ORDERS, ORDERS, PRODUCTS, RECEIPT, sampleFormats, STOCK_VALUE, TODAY, WAITING } from "@/lib/landing/sample";
import { getI18n } from "@/lib/i18n/server";

const TONE = { approval: "bg-warning-bg text-warning-ink", arriving: "bg-surface text-ink", received: "bg-success-bg text-success-ink" } as const;

/** A still picture of the overview: nothing in it can be pressed, so nothing in it looks like a button. */
export async function DashboardPreview() {
  const { t, language } = await getI18n();
  const f = sampleFormats(language);
  const status = { approval: t("landing.status.approval"), arriving: t("landing.status.arriving", { day: f.weekdayLong(FRIDAY) }), received: t("landing.status.received", { n: RECEIPT.qty }) };
  const most = Math.max(...FORECAST.map((d) => d.units));

  return (
    <section id="product" aria-label={t("landing.dash.label")} className="container-page relative -mt-12 lg:-mt-40">
      <div className="board">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-1 pb-4">
          <h2 className="text-[16px] font-semibold lg:text-[20px]">{t("landing.dash.title")}</h2>
          <p className="text-[14px] text-muted">
            {f.date(TODAY)}, {t("landing.dash.sample").toLocaleLowerCase(language)}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure label={t("landing.dash.value")} value={f.dongShort(STOCK_VALUE)} />
          <Figure label={t("landing.dash.open")} value={f.number(OPEN_ORDERS)} note={t("landing.dash.openNote", { n: WAITING })} />
          <Figure label={t("landing.dash.low")} value={f.number(LOW_STOCK.length)} className="max-md:hidden" />
          <Figure label={t("landing.dash.products")} value={f.number(PRODUCTS)} className="max-md:hidden" />
        </dl>

        <div className="mt-3 grid gap-3 lg:grid-cols-[1.25fr_1fr]">
          <div className="tile">
            <h3 className="text-[14px] font-semibold">{t("landing.dash.restock")}</h3>
            <ul className="mt-2 divide-y divide-line-soft">
              {LOW_STOCK.map((x) => (
                <li key={x.item} className="grid grid-cols-[1fr_auto] items-center gap-x-4 py-3 last:pb-0">
                  <span className="text-[14px] font-medium">{t(x.item)}</span>
                  <span className="text-right text-[14px] font-semibold tabular-nums">{t("landing.dash.order", { n: t("landing.packs", { n: x.packs }) })}</span>
                  <span className="text-[12px] text-muted">{t("landing.left", { n: x.onHand })}</span>
                  <span className={`text-right text-[12px] tabular-nums ${x.daysLeft < x.leadDays ? "font-medium text-primary-deep" : "text-muted"}`}>
                    {t("landing.runsOut", { days: t("landing.days", { n: f.number(x.daysLeft, { maximumFractionDigits: 1 }) }) })}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="tile max-md:hidden">
            <h3 className="text-[14px] font-semibold">{t("landing.dash.forecast")}</h3>
            <p className="mt-1 text-[14px] text-muted">
              {t(COLA.item)}: <span className="font-semibold text-ink">{f.number(FORECAST_TOTAL)}</span>
            </p>
            <ol className="mt-4 grid h-[124px] grid-cols-7 gap-2">
              {FORECAST.map((d) => (
                <li key={d.date} className="flex flex-col justify-end text-center text-[12px] text-muted">
                  <span className="tabular-nums">{d.units}</span>
                  <span className="mt-1 block rounded-t-[4px] bg-primary-soft" style={{ height: `${(d.units / most) * 72}px` }} aria-hidden />
                  <span className="mt-1.5">{f.weekday(d.date)}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="tile mt-3 max-md:hidden">
          <h3 className="text-[14px] font-semibold">{t("landing.dash.orders")}</h3>
          <ul className="mt-3 grid gap-x-8 gap-y-3 lg:grid-cols-3">
            {ORDERS.map((o) => (
              <li key={o.code} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium">{o.code}</span>
                  <span className="block text-[12px] text-muted">{t(o.item)}</span>
                </span>
                <span className={`rounded-md px-2 py-1 text-[12px] font-medium whitespace-nowrap ${TONE[o.status]}`}>{status[o.status]}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function Figure({ label, value, note, className = "" }: { label: string; value: string; note?: string; className?: string }) {
  return (
    <div className={`tile ${className}`}>
      <dt className="text-[12px] text-muted lg:text-[14px]">{label}</dt>
      <dd className="mt-1 text-[20px] font-semibold tracking-[-0.02em] whitespace-nowrap tabular-nums lg:text-[32px]">{value}</dd>
      {note && <dd className="mt-1 text-[12px] text-muted">{note}</dd>}
    </div>
  );
}
