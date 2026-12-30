import Link from "@/components/ui/Link";
import { getI18n } from "@/lib/i18n/server";
import type { StoreAccess } from "@/lib/server/permissions/access";
import { getTreasury, ownerWalletBalance } from "@/lib/server/services/treasury";
import { ChainRef } from "./Address";
import { ReceiveUsdc } from "./WalletAddress";

/**
 * How much USDC the owner has, where it is, and the address to receive more. For the owner only, once there is a wallet.
 * A figure the chain did not give is "unknown", and then there is no total either.
 */
export async function MyMoney({ access }: { access: StoreAccess }) {
  const d = await getTreasury(access);
  if (!d.wallet) return null;
  const { t, fmt } = await getI18n();
  const wallet = d.configured ? await ownerWalletBalance(d.wallet.address) : null;
  const state = d.vault ? d.vault.state : { freeMinor: "0", lockedMinor: "0" };
  const free = state?.freeMinor ?? null;
  const locked = state?.lockedMinor ?? null;
  const total = wallet === null || free === null || locked === null ? null : (BigInt(wallet) + BigInt(free) + BigInt(locked)).toString();
  const money = (v: string | null) => (v === null ? t("treasury.balanceUnknown") : fmt.money(v, "USDC"));
  const parts = [["money.inWallet", wallet, "money.inWalletHint"], ["money.inVault", free, "money.inVaultHint"], ["treasury.locked", locked, "money.lockedHint"]] as const;
  return (
    <section className="app-card mb-5" aria-label={t("money.title")}>
      <div className="card-head">
        <h2 className="card-title">{t("money.title")}</h2>
        <span className="badge badge-warning">{t("money.test")}</span>
      </div>
      <div className="px-5 py-5 sm:px-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:gap-10">
          <div className="shrink-0">
            <p className="text-[13px] text-muted">{t("money.total")}</p>
            <p className="num mt-1 text-[28px] font-[660]" data-testid="money-total">{money(total)}</p>
          </div>
          <dl className="grid flex-1 gap-3 sm:grid-cols-3 sm:gap-5">
            {parts.map(([label, value, hint]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 sm:block">
                <dt className="text-[13px] text-muted">{t(label)}<span className="block text-[12px] text-subtle sm:hidden">{t(hint)}</span></dt>
                <dd className="num shrink-0 text-[16px] font-[620] sm:mt-0.5">{money(value)}</dd>
                <dd className="hidden text-[12px] text-subtle sm:block">{t(hint)}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line-soft pt-4">
          <p className="flex min-w-0 items-center gap-2 text-[13px] text-muted">{t("treasury.walletAddress")}<ChainRef value={d.wallet.address} explorerUrl={null} short /></p>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <Link href="/app/treasury" className="btn btn-ghost btn-sm">{t("money.open")}</Link>
            <ReceiveUsdc address={d.wallet.address} explorerUrl={d.wallet.explorerUrl} faucet={!d.local} />
          </div>
        </div>
      </div>
    </section>
  );
}
