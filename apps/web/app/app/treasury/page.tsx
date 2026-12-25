import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { Banknote, ExternalLink, Lock, LockKeyhole, Truck, Unplug, Wallet } from "lucide-react";
import { ChainRef } from "@/components/app/chain/Address";
import { OperationList } from "@/components/app/chain/OperationList";
import { CreateRecovery, UseRecovery } from "@/components/app/chain/Recovery";
import { ChangeLimits, CreateVault, Deposit, FreezeSwitch, ReconcileButton, SupplierWalletSwitch, SwitchWorker, SyncButton, Withdraw } from "@/components/app/chain/VaultActions";
import { BudgetCard } from "@/components/app/finance/BudgetCard";
import { CreateOwnerWallet } from "@/components/app/OwnerWallet";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import type { OwnerSigner } from "@/lib/client/owner-wallet";
import { getAppContext } from "@/lib/server/active-store";
import { ownerSigner } from "@/lib/server/chain/signer";
import { circleWalletsConfigured, getEnv } from "@/lib/server/env";
import { hasPermission, requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { getTreasury, ownerWalletBalance, type TreasuryDto } from "@/lib/server/services/treasury";

export const generateMetadata = pageTitle("treasury.budgetPageTitle");

const FAUCET = "https://faucet.circle.com/";

export default async function TreasuryPage() {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const arc = store.mode === "ARC_TESTNET";
  const seesBudget = hasPermission(access, "finance.read");
  return (
    <>
      <PageHeader title={t("common.budget")} subtitle={t(arc ? "treasury.subtitleArc" : "treasury.subtitleOff")} meta={arc ? <span className="badge badge-warning">ARC TESTNET</span> : undefined} action={arc && hasPermission(access, "treasury.read") ? <SyncButton storeId={store.id} /> : undefined} />
      <div className="space-y-5">
        {arc && (hasPermission(access, "treasury.read") ? <Vault access={access} /> : <Notice icon={<Lock size={17} />} title={t("treasury.ownerOnly")} />)}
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

async function Vault({ access }: { access: StoreAccess }) {
  const { t, fmt } = await getI18n();
  const [d, signer] = await Promise.all([getTreasury(access), ownerSigner(access)]);
  const balance = d.wallet && d.configured ? await ownerWalletBalance(d.wallet.address) : null;
  const s = d.vault?.state ?? null;
  const usdc = (v: string) => fmt.money(v, "USDC");
  const ready = d.wallet !== null && d.wallet.recovery.testedAt !== null;

  return (
    <>
      <p className="text-[13px] text-muted">{t(d.local ? "treasury.localChain" : "treasury.testMoney")}</p>
      {!d.configured && <Notice icon={<Unplug size={17} />} title={t("treasury.notConfigured")}>{t("treasury.notConfiguredBody")}</Notice>}

      {s && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard icon={Banknote} label={t("treasury.free")} value={usdc(s.freeMinor)} note={t("treasury.vault")} />
          <MetricCard icon={LockKeyhole} label={t("treasury.locked")} value={usdc(s.lockedMinor)} note={t("treasury.ofLimit", { limit: usdc(s.maxLockedMinor) })} />
          <MetricCard icon={Truck} label={t("treasury.spentToday")} value={usdc(s.spentTodayMinor)} note={<>{t("treasury.ofLimit", { limit: usdc(s.maxDailyMinor) })}<br />{t("treasury.resetsAt", { at: fmt.dateTime(s.dayEnd) })}</>} />
          <MetricCard icon={Truck} label={t("treasury.spentPeriod")} value={usdc(s.spentPeriodMinor)} note={<>{t("treasury.ofLimit", { limit: usdc(s.maxPeriodMinor) })}<br />{t("treasury.resetsAt", { at: fmt.dateTime(s.periodEnd) })}</>} />
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <OwnerWalletCard d={d} signer={signer} balance={balance} />
        <section className="app-card" aria-label={t("treasury.vault")}>
          <div className="card-head">
            <h2 className="card-title">{t("treasury.vault")}</h2>
            {s && <span className={`badge badge-${s.frozen ? "danger" : "success"} badge-dot`}>{t(s.frozen ? "treasury.frozen" : "treasury.active")}</span>}
          </div>
          <div className="space-y-4 px-5 py-5 sm:px-6">
            <p className="text-[13px] leading-relaxed text-muted">{t("treasury.vaultSub")}</p>
            {d.vault ? (
              <>
                <div><p className="label">{t("treasury.vaultAddress")}</p><ChainRef value={d.vault.address} explorerUrl={d.vault.explorerUrl} /></div>
                <p className="text-[12.5px] text-subtle">{d.vault.syncedAt ? t("treasury.asOf", { at: fmt.dateTime(d.vault.syncedAt), block: d.vault.syncedBlock }) : t("treasury.neverSynced")}</p>
                {signer && s && (
                  <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">
                    <Deposit signer={signer} availableMinor={balance} disabled={!ready || !d.configured} />
                    <Withdraw signer={signer} availableMinor={s.freeMinor} startMinor={s.freeMinor} disabled={!d.configured || s.freeMinor === "0"} />
                    <FreezeSwitch signer={signer} frozen={s.frozen} />
                  </div>
                )}
                {signer && !ready && <p className="text-[12.5px] text-muted">{t("error.recoveryRequired")}</p>}
              </>
            ) : signer && d.configured ? (
              <>
                <p className="text-[13px] leading-relaxed text-muted">{t("treasury.createVaultHint")}</p>
                <CreateVault signer={signer} />
              </>
            ) : (
              <p className="text-[13px] text-muted">{t(d.wallet ? "treasury.notConfigured" : "wallet.noOwner")}</p>
            )}
          </div>
        </section>
      </div>

      {s && d.vault && (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="app-card" aria-label={t("treasury.limits")}>
            <div className="card-head">
              <h2 className="card-title">{t("treasury.limits")}</h2>
              {signer && <ChangeLimits key={`${s.maxOrderMinor}-${s.maxDailyMinor}-${s.maxPeriodMinor}-${s.maxLockedMinor}`} signer={signer} now={s} ceilings={d.ceilings} />}
            </div>
            {s.maxOrderMinor === "0" && <p className="mx-5 mt-5 rounded-lg bg-canvas px-4 py-3 text-[13px] sm:mx-6">{t("treasury.limitsUnset")}</p>}
            <dl className="space-y-3 px-5 py-5 text-[13.5px] sm:px-6">
              {([["wallet.perOrder", s.maxOrderMinor], ["wallet.perDay", s.maxDailyMinor], ["wallet.per30Days", s.maxPeriodMinor], ["wallet.lockedAtOnce", s.maxLockedMinor]] as const).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4"><dt className="text-muted">{t(k)}</dt><dd className="num">{usdc(v)}</dd></div>
              ))}
              <p className="hint">{t("treasury.limitsHint", { order: usdc(d.ceilings.maxOrderMinor), day: usdc(d.ceilings.maxDailyMinor), period: usdc(d.ceilings.maxPeriodMinor), locked: usdc(d.ceilings.maxLockedMinor) })}</p>
              <p className="hint">{t("treasury.windowHint")}</p>
            </dl>
          </section>
          <section className="app-card" aria-label={t("treasury.parties")}>
            <div className="card-head"><h2 className="card-title">{t("treasury.parties")}</h2></div>
            <div className="space-y-5 px-5 py-5 text-[13.5px] sm:px-6">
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
            </div>
          </section>
        </div>
      )}

      {d.vault && (
        <section className="app-card" aria-label={t("treasury.suppliers")}>
          <div className="card-head"><h2 className="card-title">{t("treasury.suppliers")}</h2></div>
          {d.suppliers.length === 0 ? (
            <EmptyState icon={Truck} title={t("treasury.suppliersEmpty")} compact action={<Link className="btn btn-ghost btn-sm" href="/app/suppliers">{t("nav.suppliers")}</Link>}>{t("treasury.suppliersEmptyBody")}</EmptyState>
          ) : (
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
          )}
        </section>
      )}

      {(d.operations.length > 0 || d.vault) && (
        <section className="app-card" aria-label={t("treasury.history")}>
          <div className="card-head">
            <h2 className="card-title">{t("treasury.history")}</h2>
            <Link className="text-[13px] font-[560] text-primary hover:underline" href="/app/transactions">{t("common.transactions")}</Link>
          </div>
          <div className="space-y-5 px-5 py-5 sm:px-6">
            <OperationList storeId={access.storeId} items={d.operations} canManage={hasPermission(access, "treasury.manage")} />
            {d.vault && d.configured && <ReconcileButton storeId={access.storeId} />}
          </div>
        </section>
      )}
    </>
  );
}

async function OwnerWalletCard({ d, signer, balance }: { d: TreasuryDto; signer: OwnerSigner | null; balance: string | null }) {
  const { t, fmt } = await getI18n();
  const w = d.wallet;
  const r = w?.recovery;
  return (
    <section className="app-card" aria-label={t("treasury.ownerWallet")}>
      <div className="card-head">
        <h2 className="card-title">{t("treasury.ownerWallet")}</h2>
        {w && <span className="badge badge-success badge-dot">{t("treasury.created")}</span>}
      </div>
      <div className="space-y-4 px-5 py-5 sm:px-6">
        {!w ? (
          circleWalletsConfigured() ? <CreateWallet /> : (
            <div className="flex gap-3 text-[13px] leading-relaxed text-muted"><Wallet size={17} className="mt-0.5 shrink-0" /><p><b className="block font-[600] text-ink">{t("treasury.circleWalletsAreNotConfigured")}</b>{t("treasury.thisServerHasNoCircleModular")}{" "}<code className="font-mono text-[12px]">CIRCLE_CLIENT_KEY</code>{" "}{t("treasury.inThe")}{" "}<code className="font-mono text-[12px]">{t("treasury.env")}</code>{" "}{t("treasury.fileOfTheServer")}</p></div>
          )
        ) : (
          <>
            <div><p className="label">{t("treasury.walletAddress")}</p><ChainRef value={w.address} explorerUrl={w.explorerUrl} /></div>
            <div className="flex items-baseline justify-between gap-4 text-[13.5px]"><span className="text-muted">{t("treasury.walletBalance")}</span><span className="num text-[16px] font-[620]">{balance === null ? t("treasury.balanceUnknown") : fmt.money(balance, "USDC")}</span></div>
            {!d.local && <a className="inline-flex items-center gap-1 text-[12.5px] font-[560] text-primary hover:text-primary-hover" href={FAUCET} target="_blank" rel="noopener noreferrer">{t("treasury.getTestUsdcCircleFaucet")}{" "}<ExternalLink size={13} /></a>}
            <div className="space-y-3 border-t border-line-soft pt-4">
              <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-[580]">{t("recovery.title")}<span className={`badge badge-${r?.testedAt ? "success" : "warning"}`}>{r?.testedAt ? t("recovery.stateTested", { at: fmt.dateTime(r.testedAt) }) : t(r?.registeredAt ? "recovery.stateRegistered" : "recovery.stateNone")}</span></p>
              <p className="text-[13px] leading-relaxed text-muted">{t(r?.registeredAt && !r.testedAt ? "recovery.tryOutWhy" : "recovery.why")}{!r?.testedAt && ` ${t("recovery.required")}`}</p>
              {!signer ? <p className="hint">{t("treasury.noSignerHere")}</p> : r?.registeredAt && r.address ? <UseRecovery signer={signer} recoveryAddress={r.address} tested={r.testedAt !== null} /> : <CreateRecovery signer={signer} />}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

async function CreateWallet() {
  const { store } = await getAppContext();
  return <CreateOwnerWallet storeId={store.id} clientKey={getEnv().CIRCLE_CLIENT_KEY} clientUrl={getEnv().CIRCLE_CLIENT_URL} usernameBase={`stockai-${store.id.slice(0, 8)}`} />;
}
