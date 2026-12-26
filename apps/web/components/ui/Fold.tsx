import { ChevronDown } from "lucide-react";

/** A card that stays closed until someone wants the details. */
export function Fold({ title, open, id, children, badge }: { title: string; open?: boolean; id?: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <details id={id} className="app-card group scroll-mt-28" open={open}>
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-5 py-4 text-[14px] font-[600] sm:px-6">
        <span className="flex min-w-0 flex-wrap items-center gap-2">{title}{badge}</span>
        <ChevronDown size={17} className="shrink-0 text-subtle transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-line-soft px-5 py-5 sm:px-6">{children}</div>
    </details>
  );
}
