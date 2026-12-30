import Link from "@/components/ui/Link";
import { Check } from "lucide-react";

export type StepperItem = { key: string; label: string; done: boolean; now: boolean; href?: string; /** said to screen readers and shown under the label */ note?: string };

/** Steps in order: a line of circles; on a phone only the current one is named. Never by color alone: done steps carry a tick. */
export function Stepper({ items, label }: { items: StepperItem[]; label: string }) {
  const now = items.findIndex((s) => s.now);
  return (
    <>
    <ol aria-label={label} className="stepper">
      {items.map((s, i) => {
        const body = (
          <>
            <span className="stepper-dot">{s.done ? <Check size={14} strokeWidth={3} aria-hidden /> : i + 1}</span>
            <span className="min-w-0">
              <span className="block text-[13px] font-[580] leading-snug">{s.label}</span>
              {s.note && <span className="block text-[12px] leading-snug text-subtle">{s.note}</span>}
            </span>
          </>
        );
        return (
          <li key={s.key} data-step={s.key} data-state={s.now ? "now" : s.done ? "done" : "todo"} aria-current={s.now ? "step" : undefined}>
            {s.href ? <Link href={s.href} className="stepper-body">{body}</Link> : <span className="stepper-body">{body}</span>}
          </li>
        );
      })}
    </ol>
    {now >= 0 && <p aria-hidden className="mt-1 text-[13px] font-[580] lg:hidden"><span className="text-subtle">{now + 1}/{items.length}</span> {items[now]!.label}</p>}
    </>
  );
}
