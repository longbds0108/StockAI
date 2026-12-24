import type { LucideIcon } from "lucide-react";

type Props = { icon: LucideIcon; label: string; value: string; note?: React.ReactNode; muted?: boolean };

/** A KPI tile. Pass value "—" with a note when the data does not exist yet: never a made-up number. */
export function MetricCard({ icon: Icon, label, value, note, muted }: Props) {
  return (
    <div className="app-card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12.5px] font-[540] text-muted">{label}</p>
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-canvas text-muted ring-1 ring-line-soft">
          <Icon size={16} strokeWidth={1.8} />
        </span>
      </div>
      <p className={`num mt-2 text-[24px] sm:text-[28px] ${muted ? "text-subtle" : "text-ink"}`}>{value}</p>
      {note && <p className="mt-0.5 text-[12px] text-subtle">{note}</p>}
    </div>
  );
}
