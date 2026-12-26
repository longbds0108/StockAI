import { cookies } from "next/headers";
import Link from "next/link";
import { ArrowRight, ClipboardCheck, FileSpreadsheet, LineChart, ReceiptText, ScanLine, type LucideIcon } from "lucide-react";
import { AddProductPanel } from "@/components/app/AddProductPanel";
import { VaultSetup } from "@/components/app/chain/VaultSetup";
import { BudgetCard } from "@/components/app/finance/BudgetCard";
import { SkipVault } from "@/components/app/setup/SkipVault";
import { PageHeader } from "@/components/ui/PageHeader";
import { Stepper } from "@/components/ui/Stepper";
import { CATEGORY_LABEL } from "@/lib/i18n/labels";
import { getI18n, pageTitle } from "@/lib/i18n/server";
import { getAppContext } from "@/lib/server/active-store";
import { ownerSigner } from "@/lib/server/chain/signer";
import { getDb } from "@/lib/server/db";
import { circleWalletsConfigured, getEnv } from "@/lib/server/env";
import { hasPermission, requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { getSetup, SKIP_COOKIE, type Setup, type SetupStep } from "@/lib/server/services/setup";
import { getTreasury, ownerWalletBalance } from "@/lib/server/services/treasury";

export const generateMetadata = pageTitle("setup.pageTitle");

export default async function SetupPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const skipped = (await cookies()).get(SKIP_COOKIE)?.value ?? "";
  const s = await getSetup(access, skipped);
  const wanted = (await searchParams).step as SetupStep | undefined;
  const step = wanted && s.steps.includes(wanted) ? wanted : s.current;
  const next = s.steps[s.steps.indexOf(step) + 1];
  const note = (x: SetupStep) => (x === "VAULT" && s.later ? t("setup.later") : undefined);
  return (
    <div className="mx-auto max-w-[920px]">
      <PageHeader title={t("setup.title")} subtitle={t("setup.subtitle")} />
      <div className="app-card mb-5 px-5 py-4 sm:px-6">
        <Stepper label={t("setup.title")} items={s.steps.map((x) => ({ key: x, label: t(`setup.${x}`), done: s.done[x], now: x === step, href: `/app/setup?step=${x}`, note: note(x) }))} />
      </div>
      <section className="app-card p-5 sm:p-7" aria-label={t(`setup.${step}`)}>
        <p className="text-[12.5px] font-[600] text-primary-deep">{t("setup.stepOf", { n: s.steps.indexOf(step) + 1, all: s.steps.length })}</p>
        <h2 className="mt-1 text-[20px] font-[660] tracking-[-0.02em]">{t(`setup.${step}.title`)}</h2>
        <p className="mt-1.5 max-w-[640px] text-[14px] leading-relaxed text-muted">{t(`setup.${step}.why`)}</p>
        <div className="mt-6">
          {step === "STORE" && <StoreStep />}
          {step === "PRODUCTS" && <ProductsStep access={access} products={s.products} />}
          {step === "VAULT" && <VaultStep access={access} email={actor.email ?? "—"} />}
          {step === "BUDGET" && <BudgetCard access={access} />}
          {step === "START" && <StartStep access={access} setup={s} />}
        </div>
        {next && (
          <div className="mt-7 flex flex-wrap items-center gap-2 border-t border-line-soft pt-5">
            {step === "VAULT" && !s.done.VAULT ? (
              <SkipVault storeId={store.id} cookie={SKIP_COOKIE} skipped={skipped} />
            ) : (
              <Link href={`/app/setup?step=${next}`} className={`btn btn-${s.done[step] ? "primary" : "ghost"}`}>{t(s.done[step] ? "setup.next" : "setup.nextWithout")}<ArrowRight size={16} /></Link>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

async function StoreStep() {
  const { t } = await getI18n();
  const { store } = await getAppContext();
  return (
    <dl className="max-w-[460px] divide-y divide-line-soft rounded-xl border border-line-soft text-[13.5px]">
      {[[t("common.storeName"), store.name], [t("common.businessType"), t(CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL])], [t("settings.timeZone"), store.timezone], [t("setup.currency"), "USDC"]].map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 px-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="min-w-0 truncate font-[560]">{v}</dd></div>
      ))}
      <div className="px-4 py-2.5"><Link href="/app/settings" className="text-[13px] font-[560] text-primary-deep hover:underline">{t("setup.changeStore")}</Link></div>
    </dl>
  );
}

async function ProductsStep({ access, products }: { access: StoreAccess; products: number }) {
  const { t } = await getI18n();
  if (!hasPermission(access, "product.create")) return <p className="alert-info">{t("setup.askOwnerForProducts")}</p>;
  const names = await getDb().product.findMany({ where: { storeId: access.storeId, active: true }, select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: 6 });
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <AddProductPanel storeId={access.storeId} tone={products ? "ghost" : "primary"} />
        <Link href="/app/inventory/import" className="btn btn-ghost"><FileSpreadsheet size={16} />{t("common.importFromCsv")}</Link>
      </div>
      {products > 0 && (
        <div>
          <p className="text-[13px] font-[580]">{t("setup.productsReady", { n: products })}</p>
          <ul className="mt-2 flex flex-wrap gap-2">{names.map((p) => <li key={p.id} className="badge badge-neutral">{p.name}</li>)}{products > names.length && <li className="badge badge-neutral">+{products - names.length}</li>}</ul>
        </div>
      )}
    </div>
  );
}

async function VaultStep({ access, email }: { access: StoreAccess; email: string }) {
  const { t, fmt } = await getI18n();
  const [d, signer] = await Promise.all([getTreasury(access), ownerSigner(access)]);
  const balance = d.wallet && d.configured ? await ownerWalletBalance(d.wallet.address) : null;
  const guide = await VaultSetup({ d, signer, balance, email, access: circleWalletsConfigured() ? { storeId: access.storeId, userId: access.userId, appId: getEnv().CIRCLE_APP_ID } : null });
  return (
    <div className="space-y-4">
      <p className="alert-info">{t(d.local ? "treasury.localChain" : "treasury.testMoney")}</p>
      {guide ?? <p className="text-[14px] font-[580]">{t("setup.vaultReady", { amount: fmt.money(d.vault!.state!.freeMinor, "USDC") })} <Link href="/app/treasury" className="text-primary-deep hover:underline">{t("setup.openVault")}</Link></p>}
    </div>
  );
}

async function StartStep({ access, setup }: { access: StoreAccess; setup: Setup }) {
  const { t } = await getI18n();
  const unknown = setup.products - setup.counted;
  const options: { icon: LucideIcon; key: "count" | "invoice" | "sales" | "suggest"; href: string; show: boolean }[] = [
    { icon: ClipboardCheck, key: "count", href: "/app/inventory?filter=unknown", show: unknown > 0 },
    { icon: ScanLine, key: "invoice", href: "/app/documents", show: hasPermission(access, "document.upload") },
    { icon: ReceiptText, key: "sales", href: "/app/sales", show: setup.products > 0 },
    { icon: LineChart, key: "suggest", href: "/app/forecast/recommendations", show: hasPermission(access, "forecast.read") },
  ];
  return (
    <div className="space-y-6">
      <ul className="grid gap-3 sm:grid-cols-2">
        {options.filter((o) => o.show).map(({ icon: Icon, key, href }) => (
          <li key={key}>
            <Link href={href} className="flex h-full gap-3 rounded-xl p-4 ring-1 ring-line-soft transition-colors hover:bg-canvas hover:ring-line">
              <Icon size={19} strokeWidth={1.8} className="mt-0.5 shrink-0 text-primary" />
              <span className="min-w-0"><span className="block text-[14px] font-[600]">{t(`setup.go.${key}`)}</span><span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted">{t(`setup.go.${key}.why`)}</span></span>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/app/dashboard" className="btn btn-primary">{t("setup.openOverview")}<ArrowRight size={16} /></Link>
    </div>
  );
}
