import type { LucideIcon } from "lucide-react";

type Props = {
  icon: LucideIcon;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  compact?: boolean;
};

export function EmptyState({ icon: Icon, title, children, action, compact }: Props) {
  return (
    <div className={`flex flex-col items-center text-center ${compact ? "px-4 py-8" : "px-6 py-14"}`}>
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary-light text-primary ring-4 ring-primary-light/50">
        <Icon size={20} strokeWidth={1.8} />
      </span>
      <h3 className={`mt-4 font-[620] tracking-[-0.01em] ${compact ? "text-[14px]" : "text-[16px]"}`}>{title}</h3>
      {children && <div className="mt-1 max-w-sm text-[13px] leading-relaxed text-muted">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
