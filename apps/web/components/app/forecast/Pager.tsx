import { getI18n } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";

/** Previous / next links for a server-paged list. Keeps the other query parameters of the page. */
export async function Pager({
  basePath,
  params,
  page,
  totalPages,
  total,
  param = "page",
}: {
  basePath: string;
  params: Record<string, string | undefined>;
  page: number;
  totalPages: number;
  total: number;
  param?: string;
}) {
  const { t, fmt } = await getI18n();
  if (totalPages <= 1) return null;
  const href = (p: number) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    if (p > 1) sp.set(param, String(p));
    const qs = sp.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  return (
    <nav aria-label={t("common.pagination")} className="mt-4 flex items-center justify-between gap-3 text-[13px] text-muted">
      <span className="num">{t("forecast.pageProducts", { page, totalPages, total: fmt.num(total, 0) })}</span>
      <span className="flex gap-2">
        {page > 1 ? <Link href={href(page - 1)} className="btn btn-quiet btn-sm">{t("forecast.previousPage")}</Link> : <span className="btn btn-quiet btn-sm opacity-40" aria-disabled="true">{t("forecast.previousPage")}</span>}
        {page < totalPages ? <Link href={href(page + 1)} className="btn btn-quiet btn-sm">{t("common.nextPage")}</Link> : <span className="btn btn-quiet btn-sm opacity-40" aria-disabled="true">{t("common.nextPage")}</span>}
      </span>
    </nav>
  );
}
