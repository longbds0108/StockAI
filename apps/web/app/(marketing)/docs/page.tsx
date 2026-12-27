import type { Metadata } from "next";
import { ChevronDown, ExternalLink } from "lucide-react";
import { CEILINGS } from "@stockai/chain";
import { Footer } from "@/components/marketing/Footer";
import { SiteNavbar } from "@/components/marketing/SiteNavbar";
import { GUIDE, type GuideText } from "@/lib/docs/guide";
import { getI18n } from "@/lib/i18n/server";
import { FAUCET, LINKS } from "@/lib/links";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("docs.pageTitle"), description: t("docs.intro") };
}

export default async function DocsPage() {
  const { t, fmt } = await getI18n();
  const usdc = (minor: bigint) => fmt.number(Number(minor) / 1_000_000);
  const limits = { order: usdc(CEILINGS.maxOrder), day: usdc(CEILINGS.maxDaily), period: usdc(CEILINGS.maxPeriod) };

  /** The names of buttons and pages stand out, the rest is plain text. */
  const write = ({ text, names = {} }: GuideText) => {
    const marked = t(text, { ...limits, ...Object.fromEntries(Object.entries(names).map(([k, key]) => [k, `\n${t(key)}\n`])) });
    return marked.split("\n").map((part, i) => (i % 2 ? <strong key={i} className="font-semibold text-ink">{part}</strong> : part));
  };

  return (
    <>
      <SiteNavbar />
      <main id="top" className="container-page pt-8 pb-16 lg:pt-14 lg:pb-24">
        <h1 className="title">{t("docs.title")}</h1>
        <p className="mt-3 max-w-[36rem] text-balance text-[16px] leading-[1.6] text-muted lg:text-[20px]">{t("docs.intro")}</p>

        <div className="mt-8 grid gap-10 lg:mt-12 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-16">
          <nav aria-label={t("docs.contents")} className="lg:sticky lg:top-[104px] lg:self-start">
            <ul className="flex flex-wrap gap-2 lg:flex-col lg:gap-1">
              {GUIDE.map(({ id, icon: Icon, title }) => (
                <li key={id}>
                  <a href={`#${id}`} className="inline-flex min-h-11 items-center gap-2.5 rounded-lg border border-line px-3 text-[14px] font-medium text-ink hover:bg-surface lg:flex lg:border-transparent">
                    <Icon size={16} className="shrink-0 text-primary-deep" aria-hidden />
                    {t(title)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="max-w-[44rem] space-y-12 lg:space-y-16">
            {GUIDE.map(({ id, title, steps, notes, questions }) => (
              <section key={id} id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24">
                <h2 id={`${id}-title`} className="text-[24px] leading-[1.2] font-bold tracking-[-0.02em] lg:text-[32px]">
                  {t(title)}
                </h2>
                {steps && (
                  <ol className="mt-5 space-y-4">
                    {steps.map((s, i) => (
                      <li key={s.text} className="grid grid-cols-[2rem_1fr] gap-3 text-[16px] leading-[1.6] text-body">
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-blush text-[14px] font-semibold text-primary-deep" aria-hidden>
                          {i + 1}
                        </span>
                        <p>{write(s)}</p>
                      </li>
                    ))}
                  </ol>
                )}
                {notes && (
                  <div className={`mt-5 space-y-2 text-[16px] leading-[1.6] text-body ${steps ? "rounded-xl bg-surface px-5 py-4" : ""}`}>
                    {notes.map((n) => (
                      <p key={n.text}>{write(n)}</p>
                    ))}
                  </div>
                )}
                {id === "money" && (
                  <a href={FAUCET} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm mt-4">
                    {t("docs.money.faucet")}
                    <ExternalLink size={15} aria-hidden />
                  </a>
                )}
                {questions && (
                  <div className="mt-4 divide-y divide-line-soft border-y border-line-soft">
                    {questions.map(({ q, a }) => (
                      <details key={q} className="group">
                        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-[16px] font-semibold [&::-webkit-details-marker]:hidden">
                          {t(q)}
                          <ChevronDown size={18} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
                        </summary>
                        <p className="pb-5 text-[16px] leading-[1.6] text-body">{write(a)}</p>
                      </details>
                    ))}
                  </div>
                )}
              </section>
            ))}
            <p className="rounded-xl bg-blush px-5 py-4 text-[16px] leading-[1.6] text-ink">{t("docs.safety")}</p>
            <a href={LINKS.getStarted} className="btn btn-primary">
              {t("landing.getStarted")}
            </a>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
