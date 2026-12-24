import Link from "next/link";
import { ChevronRight } from "lucide-react";

/** Cursor pagination: "first page" and "next page" links (the API is cursor based, so there is no page count). */
export function Pagination({ basePath, nextCursor, isFirst, params = {} }: { basePath: string; nextCursor: string | null; isFirst: boolean; params?: Record<string, string | undefined> }) {
  if (!nextCursor && isFirst) return null;
  const href = (cursor?: string) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    if (cursor) q.set("cursor", cursor);
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  return (
    <nav aria-label="Phân trang" className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3 sm:px-5">
      {isFirst ? <span /> : <Link href={href()} className="btn btn-ghost btn-sm">Về trang đầu</Link>}
      {nextCursor && (
        <Link href={href(nextCursor)} className="btn btn-ghost btn-sm">
          Trang sau <ChevronRight size={15} />
        </Link>
      )}
    </nav>
  );
}
