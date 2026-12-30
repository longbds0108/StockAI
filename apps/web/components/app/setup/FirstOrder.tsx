import Link from "@/components/ui/Link";
import { ArrowRight, Check } from "lucide-react";
import { getI18n } from "@/lib/i18n/server";
import type { FirstOrderPath } from "@/lib/server/services/setup";

const HREF = { count: "/app/inventory?filter=unknown", sales: "/app/sales", price: "/app/suppliers", order: "/app/orders/new" } as const;

/** The way from an empty store to its first purchase order, read from the store's real records. Gone after the first order. */
export async function FirstOrder({ path }: { path: FirstOrderPath }) {
  const { t } = await getI18n();
  // recording sales helps the suggestions but never stands in the way
  const now = path.steps.find((s) => !s.done && s.key !== "sales");
  return (
    <ol className="divide-y divide-line-soft" data-testid="first-order">
      {path.steps.map((s, i) => (
        <li key={s.key} aria-current={s === now ? "step" : undefined} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
          <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-[620] ${s.done ? "bg-success-bg text-success-ink" : s === now ? "bg-primary-deep text-white" : "bg-canvas text-subtle"}`}>{s.done ? <Check size={14} strokeWidth={3} aria-label={t("common.done")} /> : i + 1}</span>
          <div className="min-w-0 flex-1 basis-[220px]">
            <p className="text-[14px] font-[580]">{t(`first.${s.key}`)}{s.key === "sales" && !s.done && <span className="ml-2 text-[12px] font-[450] text-subtle">{t("first.optional")}</span>}</p>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{t(`first.${s.key}.why`)}</p>
          </div>
          <Link href={s.key === "price" && path.supplierId ? `/app/suppliers/${path.supplierId}` : HREF[s.key]} className={`btn btn-sm max-sm:ml-9 btn-${s === now ? "primary" : "ghost"}`}>{t(s.done ? "first.open" : `first.${s.key}.do`)}{s === now && <ArrowRight size={15} />}</Link>
        </li>
      ))}
    </ol>
  );
}
