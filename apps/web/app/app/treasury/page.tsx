import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { Banknote, ChevronDown, ExternalLink, Lock, Unplug } from "lucide-react";
import { ChainRef } from "@/components/app/chain/Address";
import { OperationList } from "@/components/app/chain/OperationList";
import { ChangeLimits, Deposit, FreezeSwitch, ReconcileButton, SupplierWalletSwitch, SwitchWorker, SyncButton, Withdraw } from "@/components/app/chain/VaultActions";
import { VaultSetup, vaultStep } from "@/components/app/chain/VaultSetup";
import { FAUCET } from "@/lib/links";
import { BudgetCard } from "@/components/app/finance/BudgetCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import type { OwnerSigner } from "@/lib/client/owner-wallet";
import { getAppContext } from "@/lib/server/active-store";
import { ownerSigner } from "@/lib/server/chain/signer";
import { circleWalletsConfigured, getEnv } from "@/lib/server/env";
import { hasPermission, requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { getTreasury, ownerWalletBalance, type TreasuryDto } from "@/lib/server/services/treasury";

export const generateMetadata = pageTitle("treasury.budgetPageTitle");

export default async function TreasuryPage() {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const arc = store.mode === "ARC_TESTNET";
  const seesBudget = hasPermission(access, "finance.read");
  return (
    <>
      <PageHeader title={t("nav.vault")} subtitle={t(arc ? "treasury.subtitleArc" : "treasury.subtitleOff")} meta={arc ? <span className="badge badge-warning">ARC TESTNET</span> : undefined} action={arc && hasPermission(access, "treasury.read") ? <SyncButton storeId={store.id} /> : undefined} />
      <div className="space-y-5">
        {arc && (hasPermission(access, "treasury.read") ? <Vault access={access} email={actor.email ?? "—"} /> : <Notice icon={<Lock size={17} />} title={t("treasury.ownerOnly")} />)}
        {seesBudget ? <BudgetCard access={access} /> : !arc && <div className="app-card"><EmptyState icon={Banknote} title={t("finance.notForYourRole")}>{t("finance.askTheOwner")}</EmptyState></div>}
      </div>
    </>
  );
}

function Notice({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <section className="app-card flex gap-3 p-5" aria-label={title}>
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-canvas text-muted ring-1 ring-line-soft">{icon}</span>
      <div className="min-w-0 self-center">
        <h2 className="text-[14px] font-[620]">{title}</h2>
        {children && <div className="mt-1 text-[13px] leading-relaxed text-muted">{children}</div>}
      </div>
    </section>
  );
}

async function Vault({ access, email }: { access: StoreAccess; email: string }) {
  const { t, fmt } = await getI18n();
  const [d, signer] = await Promise.all([getTreasury(access), ownerSigner(access)]);
  const balance = d.wallet && d.configured ? await ownerWalletBalance(d.wallet.address) : null;
  const s = d.vault?.state ?? null;
  const usdc = (v: string) => fmt.money(v, "USDC");
  // while something is missing, its button stands in the guide only
  const missing = hasPermission(access, "treasury.manage") ? vaultStep(d, balance) : null;

  return (
    <>
      <p className="text-[13px] text-muted">{t(d.local ? "treasury.localChain" : "treasury.testMoney")}</p>
      {!d.configured && <Notice icon={<Unplug size={17} />} title={t("treasury.notConfigured")}>{t("treasury.notConfiguredBody")}</Notice>}

      {missing && (
        <section className="app-card" aria-label={t("vaultSetup.title")}>
          <div className="card-head"><h2 className="card-title">{t("setup.VAULT.title")}</h2></div>
          <div className="p-3 sm:p-4">
            <VaultSetup d={d} signer={signer} balance={balance} email={email} access={circleWalletsConfigured() ? { storeId: access.storeId, userId: access.userId, appId: getEnv().CIRCLE_APP_ID } : null} />
          </div>
        </section>
      )}

      {s && d.vault && (
        <section className="app-card" aria-label={t("treasury.vault")}>
          <div className="card-head">
            <h2 className="card-title">{t("treasury.vault")}</h2>
            <span className={`badge badge-${s.frozen ? "danger" : "success"} badge-dot`}>{t(s.frozen ? "treasury.frozen" : "treasury.active")}</span>
          </div>
          <div className="space-y-5 px-5 py-5 sm:px-6">
            <div className="grid gap-5 sm:grid-cols-2">
              <div><p className="text-[13px] text-muted">{t("treasury.free")}</p><p className="num mt-1 text-[28px] font-[660]">{usdc(s.freeMinor)}</p><p className="hint">{t("treasury.freeHint")}</p></div>
              <div><p className="text-[13px] text-muted">{t("treasury.locked")}</p><p className="num mt-1 text-[28px] font-[660]">{usdc(s.lockedMinor)}</p><p className="hint">{t("treasury.lockedHint")}</p></div>
            </div>
            {signer && (
              <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">
                {missing !== "DEPOSIT" && <Deposit signer={signer} availableMinor={balance} disabled={!d.configured} />}
                <Withdraw signer={signer} availableMinor={s.freeMinor} startMinor={s.freeMinor} disabled={!d.configured || s.freeMinor === "0"} />
              </div>
            )}
          </div>
        </section>
      )}

      {(d.wallet || s) && (
        <div className="grid gap-5 lg:grid-cols-2">
          {d.wallet && <OwnerWalletCard d={d} signer={signer} balance={balance} />}
          {s && (
            <section className="app-card" aria-label={t("treasury.limits")}>
              <div className="card-head">
                <h2 className="card-title">{t("treasury.limits")}</h2>
                {signer && missing !== "LIMITS" && s.maxOrderMinor !== "0" && <ChangeLimits key={`${s.maxOrderMinor}-${s.maxDailyMinor}-${s.maxPeriodMinor}-${s.maxLockedMinor}`} signer={signer} now={s} ceilings={d.ceilings} />}
              </div>
              {s.maxOrderMinor === "0" && <p className="mx-5 mt-5 rounded-lg bg-canvas px-4 py-3 text-[13px] sm:mx-6">{t("treasury.limitsUnset")}</p>}
              <dl className="space-y-3 px-5 py-5 text-[13.5px] sm:px-6">
                {([["wallet.perOrder", s.maxOrderMinor, null, null], ["wallet.perDay", s.maxDailyMinor, s.spentTodayMinor, s.dayEnd], ["wallet.per30Days", s.maxPeriodMinor, s.spentPeriodMinor, s.periodEnd], ["wallet.lockedAtOnce", s.maxLockedMinor, s.lockedMinor, null]] as const).map(([k, v, used, resets]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="text-muted">{t(k)}{used !== null && used !== "0" && <span className="block text-[12px] text-subtle">{t("treasury.used", { amount: usdc(used) })}{resets && ` · ${t("treasury.resetsAt", { at: fmt.dateTime(resets) })}`}</span>}</dt>
                    <dd className="num shrink-0">{usdc(v)}</dd>
                  </div>
                ))}
                <p className="hint">{t("treasury.limitsHint", { order: usdc(d.ceilings.maxOrderMinor), day: usdc(d.ceilings.maxDailyMinor), period: usdc(d.ceilings.maxPeriodMinor), locked: usdc(d.ceilings.maxLockedMinor) })}</p>
              </dl>
            </section>
          )}
        </div>
      )}

      {d.vault && d.suppliers.length > 0 && (
        <section className="app-card" aria-label={t("treasury.suppliers")}>
          <div className="card-head"><h2 className="card-title">{t("treasury.suppliers")}</h2></div>
          <ul className="divide-y divide-line-soft px-5 pb-3 sm:px-6">
            {d.suppliers.map((w) => (
              <li key={w.id} className="flex flex-col gap-2 py-3 text-[13.5px] sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2"><Link href={`/app/suppliers/${w.supplierId}`} className="font-[580] hover:underline">{w.supplierName}</Link>
                    <span className={`badge badge-${w.status === "VERIFIED" ? "success" : "neutral"}`}>{t(w.status === "VERIFIED" ? "treasury.proved" : "treasury.notProved")}</span>
                    {w.allowed && <span className="badge badge-success">{t("treasury.allowedByVault")}</span>}
                  </p>
                  <ChainRef value={w.address} explorerUrl={null} />
                </div>
                {signer && d.configured && <SupplierWalletSwitch key={String(w.allowed)} signer={signer} wallet={w} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(d.operations.length > 0 || d.vault) && (
        <section id="requests" className="app-card scroll-mt-28" aria-label={t("treasury.history")}>
          <div className="card-head">
            <h2 className="card-title">{t("treasury.history")}</h2>
            <Link className="text-[13px] font-[560] text-primary hover:underline" href="/app/transactions">{t("common.transactions")}</Link>
          </div>
          <div className="space-y-5 px-5 py-5 sm:px-6">
            {d.vault && d.configured && <ReconcileButton storeId={access.storeId} />}
            <OperationList storeId={access.storeId} items={d.operations} canManage={hasPermission(access, "treasury.manage")} />
          </div>
        </section>
      )}

      {d.vault && (
        <details className="app-card group" open={d.vault.executor.current === false}>
          <summary className="flex cursor-pointer items-center justify-between gap-3 px-5 py-4 text-[14px] font-[600] sm:px-6">{t("treasury.technical")}<ChevronDown size={17} className="shrink-0 text-subtle transition-transform group-open:rotate-180" /></summary>
          <div className="space-y-5 border-t border-line-soft px-5 py-5 text-[13.5px] sm:px-6">
            <div>
              <p className="font-[580]">{t("treasury.vaultAddress")}</p>
              <p className="hint">{t("treasury.vaultSub")}</p>
              <ChainRef value={d.vault.address} explorerUrl={d.vault.explorerUrl} />
              <p className="hint">{d.vault.syncedAt ? t("treasury.asOf", { at: fmt.dateTime(d.vault.syncedAt), block: d.vault.syncedBlock }) : t("treasury.neverSynced")}</p>
            </div>
            <div>
              <p className="flex flex-wrap items-center gap-2 font-[580]">{t("treasury.worker")}<span className={`badge badge-${d.vault.executor.workerOnline ? "success" : "warning"} badge-dot h-auto whitespace-normal py-0.5`}>{d.vault.executor.workerOnline ? t("treasury.workerOnline", { at: fmt.dateTime(d.vault.executor.workerSeenAt) }) : t("treasury.workerOffline")}</span></p>
              <p className="hint">{t("treasury.workerHint")}</p>
              <ChainRef value={d.vault.executor.address} explorerUrl={null} />
              {d.vault.executor.current === false && (
                <div className="mt-2 space-y-2"><p className="alert-error">{t("treasury.workerOther")}</p>{signer && <SwitchWorker signer={signer} />}</div>
              )}
            </div>
            <div>
              <p className="font-[580]">{t("treasury.resolver")}</p>
              <p className="hint">{t("treasury.resolverHint")}</p>
              <ChainRef value={d.vault.resolver} explorerUrl={null} />
            </div>
            <p className="hint">{t("treasury.windowHint")}</p>
            {signer && s && (
              <div className="border-t border-line-soft pt-4">
                <p className="font-[580]">{t("treasury.emergency")}</p>
                <p className="hint mb-3">{t("treasury.emergencyHint")}</p>
                <FreezeSwitch signer={signer} frozen={s.frozen} />
              </div>
            )}
          </div>
        </details>
      )}
    </>
  );
}

async function OwnerWalletCard({ d, signer, balance }: { d: TreasuryDto; signer: OwnerSigner | null; balance: string | null }) {
  const { t, fmt } = await getI18n();
  const w = d.wallet!;
  return (
    <section className="app-card" aria-label={t("treasury.ownerWallet")}>
      <div className="card-head">
        <h2 className="card-title">{t("treasury.ownerWallet")}</h2>
        <span className="badge badge-success badge-dot">{t("treasury.created")}</span>
      </div>
      <div className="space-y-4 px-5 py-5 sm:px-6">
        <div className="flex items-baseline justify-between gap-4 text-[13.5px]"><span className="text-muted">{t("treasury.walletBalance")}</span><span className="num text-[16px] font-[620]">{balance === null ? t("treasury.balanceUnknown") : fmt.money(balance, "USDC")}</span></div>
        <div><p className="label">{t("treasury.walletAddress")}</p><ChainRef value={w.address} explorerUrl={w.explorerUrl} /></div>
        {!d.local && <a className="inline-flex items-center gap-1 text-[12.5px] font-[560] text-primary hover:text-primary-hover" href={FAUCET} target="_blank" rel="noopener noreferrer">{t("treasury.getTestUsdcCircleFaucet")}{" "}<ExternalLink size={13} /></a>}
        <p className="border-t border-line-soft pt-4 text-[13px] leading-relaxed text-muted">{signer ? <>{t("wallet.payHint")} {t("wallet.emailIsKey")}</> : t("treasury.noSignerHere")}</p>
      </div>
    </section>
  );
}
