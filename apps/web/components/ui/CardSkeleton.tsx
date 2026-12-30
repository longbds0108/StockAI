import { getI18n } from "@/lib/i18n/server";

/** Holds the place of a card that still waits for an answer from outside, so that the page around it does not jump. */
export async function CardSkeleton({ className = "", rows = 3 }: { className?: string; rows?: number }) {
  const { t } = await getI18n();
  return (
    <div className={`app-card space-y-4 p-5 sm:px-6 ${className}`} aria-busy="true" aria-label={t("loading.loading")}>
      <div className="skeleton h-4 w-40" />
      <div className="skeleton h-8 w-52 max-w-full" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-3.5" style={{ width: `${88 - i * 14}%` }} />
      ))}
    </div>
  );
}
