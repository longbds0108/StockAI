import { getI18n } from "@/lib/i18n/server";
import { EVENT_LABEL } from "@/lib/i18n/chain";
import type { EscrowDto } from "@/lib/server/services/escrow";
import { ChainRef } from "./Address";
import { OperationList } from "./OperationList";
import { SyncButton } from "./VaultActions";

/** The record behind one order's payment: addresses, deadlines, and every event read from the chain, with its proof. */
export async function TransactionDetails({ e, storeId }: { e: EscrowDto; storeId: string }) {
  const { t, fmt } = await getI18n();
  const usdc = (v: string) => fmt.money(v, "USDC");
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <dl className="space-y-3 text-[13.5px]">
        {e.terms && <div className="flex justify-between gap-4"><dt className="text-muted">{t("escrow.amount")}</dt><dd className="num font-[620]">{usdc(e.terms.amountMinor)}</dd></div>}
        {e.state && e.state.releasedMinor !== "0" && <div className="flex justify-between gap-4"><dt className="text-muted">{t("wallet.toSupplier")}</dt><dd className="num">{usdc(e.state.releasedMinor)}</dd></div>}
        {e.state && e.state.refundedMinor !== "0" && <div className="flex justify-between gap-4"><dt className="text-muted">{t("wallet.backToVault")}</dt><dd className="num">{usdc(e.state.refundedMinor)}</dd></div>}
        <div className="flex justify-between gap-4"><dt className="text-muted">{t("wallet.network")}</dt><dd>{t(e.local ? "wallet.networkLocal" : "wallet.networkValue")}</dd></div>
        <div><dt className="text-muted">{t("escrow.supplierWallet")}</dt><dd className="mt-1">{e.supplierWallet ? <ChainRef value={e.supplierWallet.address} explorerUrl={e.supplierWallet.explorerUrl} /> : t("escrow.noWallet")}</dd></div>
        {e.vault && <div><dt className="text-muted">{t("treasury.vaultAddress")}</dt><dd className="mt-1"><ChainRef value={e.vault.address} explorerUrl={null} /></dd></div>}
        {e.terms && (
          <div className="border-t border-line-soft pt-3">
            <dt className="mb-2 text-muted">{t("escrow.deadlines")}</dt>
            <dd className="space-y-1.5 text-[13px]">
              {([["wallet.validUntil", e.terms.authorizationExpiry], ["wallet.confirmBy", e.terms.confirmationDeadline], ["wallet.shipBy", e.terms.shippingDeadline], ["wallet.inspectBy", e.terms.inspectionDeadline]] as const).map(([k, v]) => (
                <p key={k} className="flex justify-between gap-4"><span className="text-subtle">{t(k)}</span><span>{fmt.dateTime(v)}</span></p>
              ))}
            </dd>
          </div>
        )}
        {e.configured && e.vault && <div className="pt-1"><SyncButton storeId={storeId} /></div>}
      </dl>
      <div className="space-y-5">
        <div>
          <h3 className="mb-2 text-[13.5px] font-[620]">{t("escrow.evidence")}</h3>
          {e.evidence.length === 0 ? <p className="text-[13px] text-muted">{t("escrow.evidenceEmpty")}</p> : (
            <ol className="space-y-2 text-[13px]" data-testid="escrow-evidence">
              {e.evidence.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-x-2"><span className="font-[560]">{t(EVENT_LABEL[v.name] ?? v.name)}</span><span className="text-[12px] text-subtle">{fmt.dateTime(v.at)}</span><ChainRef value={v.txHash} explorerUrl={v.explorerUrl} short /></li>
              ))}
            </ol>
          )}
        </div>
        {e.operations.length > 0 && (
          <div className="border-t border-line-soft pt-4">
            <h3 className="mb-3 text-[13.5px] font-[620]">{t("escrow.steps")}</h3>
            <OperationList storeId={storeId} items={e.operations} canManage={e.canManage} />
          </div>
        )}
      </div>
    </div>
  );
}
