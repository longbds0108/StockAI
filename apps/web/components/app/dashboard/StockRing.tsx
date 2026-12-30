import Link from "@/components/ui/Link";
import { getI18n } from "@/lib/i18n/server";
import type { MessageKey } from "@/lib/i18n/core";

type Counts = { out: number; low: number; unknown: number };

/** How many products are in which state. The ring and the list show the same counts; each row opens its products. */
export async function StockRing({ products, counts, className = "" }: { products: number; counts: Counts; className?: string }) {
  const { t, fmt } = await getI18n();
  const rows: { label: MessageKey; n: number; color: string; filter: string }[] = [
    { label: "common.outOfStock", n: counts.out, color: "var(--color-danger)", filter: "out" },
    { label: "common.lowStock", n: counts.low, color: "var(--color-warning)", filter: "low" },
    { label: "common.inStock", n: Math.max(0, products - counts.out - counts.low - counts.unknown), color: "var(--color-success)", filter: "all" },
    { label: "common.noStockFigure", n: counts.unknown, color: "#98a2b3", filter: "unknown" },
  ];
  const parts = rows.filter((r) => r.n > 0);
  const gap = parts.length > 1 ? 1.2 : 0;
  const share = (n: number) => (n / products) * 100;
  return (
    <section className={`app-card flex flex-col ${className}`} aria-label={t("dashboard.stockHealth")}>
      <div className="card-head"><h2 className="card-title">{t("dashboard.stockHealth")}</h2></div>
      <div className="flex flex-1 flex-col justify-center gap-5 p-5 sm:flex-row sm:items-center lg:flex-col lg:items-stretch">
        <div className="relative mx-auto size-[168px] shrink-0" aria-hidden>
          <svg viewBox="0 0 168 168" className="size-full -rotate-90">
            <circle cx="84" cy="84" r="70" fill="none" stroke="rgb(16 24 40 / 0.06)" strokeWidth="18" />
            {parts.map((r, i) => (
              <circle
                key={r.label} className="ring" cx="84" cy="84" r="70" fill="none" stroke={r.color} strokeWidth="18" pathLength="100"
                strokeDasharray={`${Math.max(0.8, share(r.n) - gap)} 100`} strokeDashoffset={-parts.slice(0, i).reduce((sum, x) => sum + share(x.n), 0)}
              />
            ))}
          </svg>
          <p className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="num text-[30px] leading-none">{fmt.num(products, 0)}</span>
            <span className="mt-1 text-[12.5px] text-muted">{t("common.products").toLowerCase()}</span>
          </p>
        </div>
        <ul className="min-w-0 flex-1 text-[13.5px] lg:flex-none">
          {rows.map((r) => (
            <li key={r.label}>
              <Link href={`/app/inventory${r.filter === "all" ? "" : `?filter=${r.filter}`}`} className="-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-canvas">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden />
                <span className="text-muted">{t(r.label)}</span>
                <span className="num ml-auto">{fmt.num(r.n, 0)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
