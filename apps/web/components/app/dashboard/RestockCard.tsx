import Link from "@/components/ui/Link";
import { ArrowRight, Sparkles } from "lucide-react";
import { Meter } from "@/components/ui/Meter";
import { getI18n } from "@/lib/i18n/server";
import type { listForecastItems } from "@/lib/server/services/forecast";

/** a bar is full at two weeks of stock: what is shown here runs out sooner */
const FULL_DAYS = 14;

/** The products to order first, from the latest forecast. It only suggests; nothing is ordered from here. */
export async function RestockCard({ list, hasRun, className = "" }: { list: Awaited<ReturnType<typeof listForecastItems>>; /** false: no forecast was made yet */ hasRun: boolean; className?: string }) {
  const { t, fmt } = await getI18n();
  return (
    <section className={`app-card card-accent flex flex-col ${className}`} aria-label={t("common.reorderSuggestions")}>
      <div className="flex items-start gap-3 px-5 pt-5">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-white text-primary shadow-[var(--shadow-card)]"><Sparkles size={17} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="card-title">{t("common.reorderSuggestions")}</h2>
          <p className="text-[12.5px] text-muted">{t("dashboard.restockWhy")}</p>
        </div>
        {list.page.total > 0 && <span className="num text-[27px] leading-none text-primary-deep">{fmt.num(list.page.total, 0)}</span>}
      </div>
      {list.items.length === 0 ? (
        <p className="px-5 py-6 text-[13.5px] text-muted">{t(hasRun ? "forecast.nothingToReorderRightNow" : "dashboard.toOrderNone")}</p>
      ) : (
        <ul className="space-y-3.5 px-5 pb-2 pt-4">
          {list.items.map((i, n) => {
            const days = i.daysOfSupply === null ? null : Math.floor(i.daysOfSupply);
            return (
              <li key={i.productId}>
                <div className="flex items-baseline justify-between gap-3">
                  <Link href={`/app/forecast/${i.productId}`} className="min-w-0 truncate text-[14px] font-[580] hover:underline">{i.name}</Link>
                  <span className="num shrink-0 text-[13px]">{t("dashboard.orderQty", { qty: fmt.num(i.reorderQty, 0), unit: fmt.unit(i.baseUnit) })}</span>
                </div>
                {days !== null && (
                  <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                    <Meter part={i.daysOfSupply! / FULL_DAYS} tone={i.risk === "STOCKOUT" || i.risk === "HIGH" ? "danger" : "warning"} order={n} />
                    <span className="min-w-[76px] text-right text-[12.5px] text-muted">{i.onHand !== null && i.onHand <= 0 ? t("common.outOfStock") : t("dashboard.daysLeft", { n: days })}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-auto px-5 pb-5 pt-3">
        <Link href="/app/forecast/recommendations" className="btn btn-ghost btn-sm w-full">{t("todo.reorder.do")}<ArrowRight size={15} /></Link>
      </div>
    </section>
  );
}
