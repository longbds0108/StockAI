import { getI18n } from "@/lib/i18n/server";
/** Shown while a workspace page loads: the shape of a page, never placeholder numbers. */
export default async function Loading() {
  const { t } = await getI18n();
  return (
    <div aria-busy="true" aria-label={t("loading.loading")}>
      <div className="mb-6 space-y-2.5">
        <div className="skeleton h-8 w-56" />
        <div className="skeleton h-4 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="app-card space-y-3 p-5">
            <div className="skeleton h-3.5 w-24" />
            <div className="skeleton h-7 w-16" />
          </div>
        ))}
      </div>
      <div className="app-card mt-5 space-y-4 p-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="skeleton h-9 w-9 shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-3.5 w-2/5" />
              <div className="skeleton h-3 w-1/4" />
            </div>
            <div className="skeleton hidden h-3.5 w-20 sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
