import { CheckCircle2, Circle, CircleAlert } from "lucide-react";
import { AuthorizeOrder } from "@/components/app/chain/EscrowActions";
import { ChangeLimits, Deposit, FreezeSwitch, SupplierWalletSwitch } from "@/components/app/chain/VaultActions";
import { VaultSetup, vaultStep } from "@/components/app/chain/VaultSetup";
import { getI18n } from "@/lib/i18n/server";
import { ownerSigner } from "@/lib/server/chain/signer";
import { circleWalletsConfigured, getEnv } from "@/lib/server/env";
import type { StoreAccess } from "@/lib/server/permissions/access";
import { payGaps, type PayGap } from "@/lib/server/procurement/readiness";
import type { EscrowDto } from "@/lib/server/services/escrow";
import type { getOrder } from "@/lib/server/services/orders";
import { getTreasury, ownerWalletBalance } from "@/lib/server/services/treasury";
import { SupplierWalletRequest } from "./SupplierWallets";

type Order = Awaited<ReturnType<typeof getOrder>>;

/**
 * Everything the payment needs, with the button for the first thing that is missing right here, so the owner does not
 * have to look for it on three pages. The payment button appears when the list is complete.
 */
export async function PayReadiness({ access, order: o, e, email, again }: { access: StoreAccess; order: Order; e: EscrowDto; email: string; again: boolean }) {
  const { t, fmt } = await getI18n();
  const [d, signer] = await Promise.all([getTreasury(access), ownerSigner(access)]);
  const balance = d.wallet && d.configured ? await ownerWalletBalance(d.wallet.address) : null;
  const usdc = (v: string) => fmt.money(v, "USDC");
  const v = d.vault?.state ?? null;
  if (o.currency !== "USDC") return <p className="alert-info">{t("escrow.notUsdc")}</p>;
  const gaps = payGaps({ amountMinor: o.totalMinor, vault: v, ceilingMinor: d.ceilings?.maxOrderMinor ?? null, wallet: e.supplierWallet, now: new Date().getTime() });
  const setup = vaultStep(d, balance);
  // a vault without money for any order yet is still being set up
  if (setup !== null && !gaps.includes("VAULT") && setup !== "DEPOSIT") gaps.unshift("VAULT");
  const first = gaps[0];
  const has = (...g: PayGap[]) => gaps.some((x) => g.includes(x));
  const rows = [
    { key: "vault", ok: !has("VAULT", "FROZEN"), text: t(has("FROZEN") ? "treasury.frozen" : "ready.vault") },
    { key: "supplier", ok: !has("SUPPLIER_WALLET", "SUPPLIER_ALLOW"), text: t("ready.supplier", { name: o.supplier.name }) },
    { key: "balance", ok: v !== null && !has("BALANCE", "VAULT"), text: v ? t("ready.balance", { free: usdc(v.freeMinor), amount: usdc(o.totalMinor) }) : t("ready.balanceNone", { amount: usdc(o.totalMinor) }) },
    { key: "limits", ok: v !== null && !has("TOO_LARGE", "LIMIT_ORDER", "LIMIT_DAY", "LIMIT_PERIOD", "LIMIT_LOCKED", "VAULT"), text: t("ready.limits") },
  ];
  if (!first && signer) return <AuthorizeOrder signer={signer} orderId={o.id} number={o.number} again={again} />;

  const fix = () => {
    if (first === "TOO_LARGE") return <p className="alert-error">{t("ready.tooLarge", { max: usdc(d.ceilings!.maxOrderMinor) })}</p>;
    if (first === "VAULT") return <VaultSetup d={d} signer={signer} balance={balance} email={email} access={circleWalletsConfigured() ? { storeId: access.storeId, userId: access.userId, appId: getEnv().CIRCLE_APP_ID } : null} />;
    if (first === "SUPPLIER_WALLET") return <SupplierWalletRequest storeId={access.storeId} supplierId={o.supplier.id} />;
    if (!signer) return <p className="alert-info">{t("treasury.noSignerHere")}</p>;
    if (first === "FROZEN") return <FreezeSwitch signer={signer} frozen />;
    if (first === "SUPPLIER_ALLOW") return <><p className="text-[13px] leading-relaxed text-muted">{t("ready.allowWhy")}</p><SupplierWalletSwitch signer={signer} wallet={e.supplierWallet!} tone="primary" /></>;
    if (first === "BALANCE") return <Deposit signer={signer} availableMinor={balance} startMinor={(BigInt(o.totalMinor) - BigInt(v!.freeMinor)).toString()} />;
    const [limit, used] = first === "LIMIT_ORDER" ? [v!.maxOrderMinor, "0"] : first === "LIMIT_DAY" ? [v!.maxDailyMinor, v!.spentTodayMinor] : first === "LIMIT_PERIOD" ? [v!.maxPeriodMinor, v!.spentPeriodMinor] : [v!.maxLockedMinor, v!.lockedMinor];
    return <><p className="text-[13px] leading-relaxed text-muted">{t(`ready.${first as "LIMIT_ORDER"}`, { limit: usdc(limit), used: usdc(used), amount: usdc(o.totalMinor) })}</p><ChangeLimits signer={signer} now={v!} ceilings={d.ceilings} /></>;
  };
  return (
    <div className="space-y-5" data-testid="pay-readiness">
      <ul className="space-y-2 text-[13.5px]" aria-label={t("ready.title")}>
        {rows.map((r, i) => {
          const now = !r.ok && rows.findIndex((x) => !x.ok) === i;
          const Icon = r.ok ? CheckCircle2 : now ? CircleAlert : Circle;
          return <li key={r.key} className={`flex gap-2.5 ${r.ok ? "text-muted" : now ? "font-[600]" : "text-subtle"}`}><Icon size={17} className={`mt-px shrink-0 ${r.ok ? "text-success" : now ? "text-primary" : ""}`} /><span>{r.text}<span className="sr-only"> · {t(r.ok ? "common.done" : "ready.missing")}</span></span></li>;
        })}
      </ul>
      {first && <div className="space-y-3 rounded-xl bg-canvas p-4">{fix()}</div>}
      {/* the supplier needs time for this, so it does not wait until the owner's own steps are done */}
      {d.configured && first !== "SUPPLIER_WALLET" && first !== "TOO_LARGE" && has("SUPPLIER_WALLET") && (
        <div className="space-y-3 rounded-xl bg-canvas p-4">
          <h3 className="text-[14px] font-[620]">{t("ready.walletMeanwhile", { name: o.supplier.name })}</h3>
          <SupplierWalletRequest storeId={access.storeId} supplierId={o.supplier.id} tone="ghost" />
        </div>
      )}
      {!first && !signer && <p className="alert-info">{t("treasury.noSignerHere")}</p>}
    </div>
  );
}
