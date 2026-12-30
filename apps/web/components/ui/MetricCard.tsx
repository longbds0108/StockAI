import type { LucideIcon } from "lucide-react";
import { CountUp } from "./CountUp";

type Props = { icon: LucideIcon; label: string; value: string; note?: React.ReactNode; muted?: boolean };

/** A KPI tile. Pass value "—" with a note when the data does not exist yet: never a made-up number. */
export function MetricCard({ icon: Icon, label, value, note, muted }: Props) {
  return (
    <div className="app-card h-full p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-[540] text-muted">{label}</p>
        <span className={`inline-flex size-9 shrink-0 items-center justify-center rounded-xl ${muted ? "bg-canvas text-subtle" : "bg-primary-light text-primary"}`}>
          <Icon size={17} strokeWidth={1.9} />
        </span>
      </div>
      <p className={`num mt-3 text-[22px] leading-tight sm:text-[27px] ${muted ? "text-subtle" : "text-ink"}`}><CountUp text={value} /></p>
      {note && <p className="mt-1 text-[12px] leading-snug text-subtle">{note}</p>}
    </div>
  );
}
