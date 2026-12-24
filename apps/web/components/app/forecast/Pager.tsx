import Link from "next/link";
import { fmtNum } from "@/lib/i18n/forecast";

/** Previous / next links for a server-paged list. Keeps the other query parameters of the page. */
export function Pager({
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
  if (totalPages <= 1) return null;
  const href = (p: number) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    if (p > 1) sp.set(param, String(p));
    const qs = sp.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  return (
    <nav aria-label="Phân trang" className="mt-4 flex items-center justify-between gap-3 text-[13px] text-muted">
      <span className="num">Trang {page} / {totalPages} · {fmtNum(total, 0)} sản phẩm</span>
      <span className="flex gap-2">
        {page > 1 ? <Link href={href(page - 1)} className="btn btn-quiet btn-sm">Trang trước</Link> : <span className="btn btn-quiet btn-sm opacity-40" aria-disabled="true">Trang trước</span>}
        {page < totalPages ? <Link href={href(page + 1)} className="btn btn-quiet btn-sm">Trang sau</Link> : <span className="btn btn-quiet btn-sm opacity-40" aria-disabled="true">Trang sau</span>}
      </span>
    </nav>
  );
}
