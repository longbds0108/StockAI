import Link from "@/components/ui/Link";
import { Meter } from "@/components/ui/Meter";
import { getI18n } from "@/lib/i18n/server";
import type { ProductRevenue } from "@/lib/server/services/finance";

/** Products by revenue, in one currency. A bar's length is the share of the first; the exact amount stands beside it. */
export async function BestSellers({ products, className = "" }: { products: ProductRevenue[]; className?: string }) {
  const { t, fmt } = await getI18n();
  const most = Number(products[0]!.revenueMinor);
  return (
    <section className={`app-card ${className}`} aria-label={t("dashboard.bestSellers")}>
      <div className="card-head">
        <h2 className="card-title">{t("dashboard.bestSellers")}</h2>
        <span className="text-right text-[12px] text-muted">{t("dashboard.bestSellersNote")}</span>
      </div>
      <ol className="space-y-[18px] p-5">
        {products.map((p, i) => (
          <li key={p.productId}>
            <div className="mb-2 flex items-baseline gap-3 text-[13.5px]">
              <Link href={`/app/inventory/${p.productId}`} className="min-w-0 truncate font-[560] hover:underline">{p.name}</Link>
              <span className="mr-auto shrink-0 text-[12px] text-subtle">{fmt.qty(p.qty)} {fmt.unit(p.baseUnit)}</span>
              <span className="num shrink-0">{fmt.money(p.revenueMinor, p.currency)}</span>
            </div>
            <Meter part={most > 0 ? Number(p.revenueMinor) / most : 0} order={i} />
          </li>
        ))}
      </ol>
    </section>
  );
}
