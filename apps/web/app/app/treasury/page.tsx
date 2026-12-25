import { getI18n, pageTitle } from "@/lib/i18n/server";
import { Suspense } from "react";
import { ExternalLink, Lock, Unplug, Wallet } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";
import { CreateOwnerWallet, WalletAddress } from "@/components/app/OwnerWallet";
import { getAppContext } from "@/lib/server/active-store";
import { circleWalletsConfigured, getEnv } from "@/lib/server/env";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getOwnerWallet, getOwnerWalletUsdc, type OwnerWalletDto } from "@/lib/server/services/owner-wallet";

export const generateMetadata = pageTitle("treasury.budgetPageTitle");

const FAUCET = "https://faucet.circle.com/";

export default async function TreasuryPage() {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const arc = store.mode === "ARC_TESTNET";
  const read = await requireStoreAccess(actor, store.id, "store.read");
  const isOwner = hasPermission(read, "treasury.manage");
  const access = arc && isOwner ? await requireStoreAccess(actor, store.id, "treasury.manage") : null;
  const wallet = access ? await getOwnerWallet(access) : null;

  return (
    <ModuleUnavailable
      info={{
        title: t("common.budget"),
        icon: Wallet,
        summary: arc ? t("treasury.theOwnerWalletTheTestVault") : t("treasury.spendingLimitsForPurchasing"),
        milestone: arc ? t("treasury.vaultAndPaymentsMilestonesM4M5") : t("treasury.milestoneM3"),
        capabilities: arc
          ? [
              t("treasury.vaultDetailsLinkedToTheOwner"),
              t("treasury.availableBalanceAndAmountsLockedFor"),
              t("treasury.aiAssistantLimitsAndSpendingPolicy"),
              t("treasury.emergencyFreeze"),
              t("treasury.depositAndWithdrawTestUsdcWith"),
              t("treasury.explorerLinkForEveryTransaction"),
            ]
          : [t("treasury.spendingPerDayAndPerPeriod"), t("treasury.spendingLimits"), t("treasury.aiAssistantPermissions")],
        principles: [
          t("treasury.storeCurrenciesAndTestUsdcAre"),
          t("treasury.usdcOnArcTestnetIsTest"),
          t("treasury.everyMoneyActionNeedsAConfirmation"),
        ],
        lead: arc ? (
          !isOwner ? (
            <WalletCard icon={<Lock size={17} />} title={t("treasury.aWalletTheStoreOwnerControls")} sub={t("treasury.arcTestnetChain5042002")}>
              <p className="text-[13px] leading-relaxed text-muted">{t("treasury.onlyTheStoreOwnerCanCreate")}</p>
            </WalletCard>
          ) : wallet ? (
            <OwnerWalletView wallet={wallet} />
          ) : !circleWalletsConfigured() ? (
            <WalletCard icon={<Unplug size={17} />} title={t("treasury.circleWalletsAreNotConfigured")} sub={t("treasury.arcTestnetChain5042002")}>
              <p className="text-[13px] leading-relaxed text-muted">
                {t("treasury.thisServerHasNoCircleModular")}{" "}
                <code className="font-mono text-[12px]">CIRCLE_CLIENT_KEY</code>{" "}{t("treasury.inThe")}{" "}<code className="font-mono text-[12px]">{t("treasury.env")}</code>{" "}{t("treasury.fileOfTheServer")}
              </p>
            </WalletCard>
          ) : (
            <WalletCard icon={<Wallet size={17} />} title={t("treasury.createTheOwnerWallet")} sub={t("treasury.circleModularWalletPasskeyArcTestnet")}>
              <CreateOwnerWallet storeId={store.id} clientKey={getEnv().CIRCLE_CLIENT_KEY} clientUrl={getEnv().CIRCLE_CLIENT_URL} usernameBase={`stockai-${store.id.slice(0, 8)}`} />
            </WalletCard>
          )
        ) : undefined,
      }}
    />
  );
}

function WalletCard({ icon, title, sub, badge, children }: { icon: React.ReactNode; title: string; sub: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="app-card p-5" aria-label={title}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-light text-primary ring-1 ring-line-soft">{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="card-title">{title}</h3>
          <p className="text-[12.5px] text-muted">{sub}</p>
        </div>
        {badge}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

async function OwnerWalletView({ wallet }: { wallet: OwnerWalletDto }) {
  const { t, fmt } = await getI18n();
  const explorer = getEnv().NEXT_PUBLIC_ARC_EXPLORER.replace(/\/$/, "");
  return (
    <WalletCard
      icon={<Wallet size={17} />}
      title={t("treasury.ownerWallet")}
      sub={`Circle Modular Wallet · passkey · Arc Testnet (chain ${wallet.chainId})`}
      badge={<span className="badge badge-success badge-dot shrink-0">{t("treasury.created")}</span>}
    >
      <p className="label">{t("treasury.walletAddress")}</p>
      <WalletAddress address={wallet.address} explorer={explorer} />
      <div className="mt-5">
        <p className="label">{t("treasury.balanceTest")}</p>
        <Suspense fallback={<div className="skeleton h-10 w-full max-w-sm" />}>
          <Balance wallet={wallet} />
        </Suspense>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-soft pt-4 text-[12.5px] text-muted">
        <span>{t("treasury.created2", { value: fmt.dateTime(wallet.linkedAt) })}</span>
        <a className="inline-flex items-center gap-1 font-[560] text-primary hover:text-primary-hover" href={FAUCET} target="_blank" rel="noopener noreferrer">
          {t("treasury.getTestUsdcCircleFaucet")}{" "}<ExternalLink size={13} />
        </a>
      </div>
      <p className="hint mt-3">{t("treasury.theVaultAndSupplierPaymentsCome")}</p>
    </WalletCard>
  );
}

async function Balance({ wallet }: { wallet: OwnerWalletDto }) {
  const { t } = await getI18n();
  let usdc: string;
  try {
    usdc = await getOwnerWalletUsdc(wallet);
  } catch {
    return <p className="alert-error">{t("treasury.theBalanceCouldNotBeRead")}</p>;
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 ring-1 ring-line-soft">
      <span className="min-w-0 text-[13px] text-ink">
        USDC <span className="ml-2 text-[12px] text-subtle">{t("treasury.erc206Decimals")}</span>
      </span>
      <span className="num shrink-0 text-[14px] font-[560] text-ink">
        {usdc} <span className="badge badge-warning ml-1">TESTNET</span>
      </span>
    </div>
  );
}
