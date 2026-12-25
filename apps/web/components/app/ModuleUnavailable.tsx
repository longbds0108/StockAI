import { getI18n } from "@/lib/i18n/server";
import Link from "next/link";
import { ArrowRight, CircleDashed, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";

export type ModuleInfo = {
  title: string;
  icon: LucideIcon;
  summary: string;
  milestone: string;
  /** What the page will contain once built. Plain capability text, never sample numbers. */
  capabilities: string[];
  /** Short notes on how this module treats data honestly (e.g. VND and USDC never summed). */
  principles?: string[];
  now?: { label: string; href: string };
  notice?: React.ReactNode;
  /** A working part of the module, shown above the "not built yet" content. */
  lead?: React.ReactNode;
};

/**
 * Shown for modules whose backend is not built yet. It says so plainly and shows no data,
 * so nobody mistakes a mock-up for real numbers.
 */
export async function ModuleUnavailable({ info }: { info: ModuleInfo }) {
  const { t } = await getI18n();
  const Icon = info.icon;
  return (
    <>
      <PageHeader
        title={info.title}
        subtitle={info.summary}
        meta={<span className="badge badge-neutral badge-dot h-auto min-h-[1.375rem] whitespace-normal py-0.5">{t("common.notAvailableYet", { milestone: info.milestone })}</span>}
      />
      {info.lead && <div className="mb-5">{info.lead}</div>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="app-card overflow-hidden">
          <div className="flex flex-col items-center border-b border-line-soft bg-[linear-gradient(180deg,var(--color-canvas),#fff)] px-6 py-12 text-center">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-primary shadow-[var(--shadow-card)] ring-1 ring-line-soft">
              <Icon size={22} strokeWidth={1.8} />
            </span>
            <h2 className="mt-4 text-[17px] font-[640] tracking-[-0.02em]">{t("common.thisFeatureIsBeingBuilt")}</h2>
            <p className="mt-1.5 max-w-md text-[13.5px] leading-relaxed text-muted">
              {t("common.thereIsNothingHereBecauseThe")}
            </p>
            {info.now && (
              <Link href={info.now.href} className="btn btn-primary mt-6">
                {t(info.now.label)} <ArrowRight size={16} />
              </Link>
            )}
          </div>
          <div className="px-5 py-5 sm:px-6">
            <h3 className="card-title">{t("common.whenFinishedThisPageWillHave")}</h3>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {info.capabilities.map((c) => (
                <li key={c} className="flex items-start gap-2.5 rounded-lg border border-dashed border-line px-3 py-2.5 text-[13px] text-muted">
                  <CircleDashed size={15} className="mt-0.5 shrink-0 text-subtle" />
                  {c}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <aside className="space-y-5">
          {info.notice}
          {info.principles && (
            <section className="app-card p-5">
              <h3 className="card-title">{t("common.dataPrinciples")}</h3>
              <ul className="mt-3 space-y-2.5 text-[13px] leading-relaxed text-muted">
                {info.principles.map((p) => (
                  <li key={p} className="flex gap-2">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary-soft" />
                    {p}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="app-card p-5">
            <h3 className="card-title">{t("common.roadmap")}</h3>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              {t("common.stockaiIsBuiltInMilestonesEach")}{" "}<span className="font-[600] text-ink">{info.milestone}</span>.
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}
