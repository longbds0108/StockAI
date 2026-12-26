import Link from "next/link";
import { ESCROW_LABEL, ESCROW_TONE, EVENT_LABEL } from "@/lib/i18n/chain";
import { getI18n } from "@/lib/i18n/server";
import type { OwnerSigner } from "@/lib/client/owner-wallet";
import type { getOrder } from "@/lib/server/services/orders";
import type { EscrowDto } from "@/lib/server/services/escrow";
import { ChainRef } from "./Address";
import { AuthorizeOrder, EscrowStep, ProposeSplit } from "./EscrowActions";
import { OperationList } from "./OperationList";
import { SyncButton } from "./VaultActions";

type Order = Awaited<ReturnType<typeof getOrder>>;

/**
 * The payment of one order: what was approved, where the money is, what can be signed now, and the proof. Buttons
 * follow the same rules as the contract; the contract still has the last word when something is signed.
 */
export async function EscrowPanel({ order: o, e, signer, storeId, now }: { order: Order; e: EscrowDto; signer: OwnerSigner | null; storeId: string; now: number }) {
  const { t, fmt } = await getI18n();
  const usdc = (v: string) => fmt.money(v, "USDC");
  const state = e.state?.name ?? null;
  const past = (iso?: string) => (iso ? Date.parse(iso) <= now : false);
  const base = signer && { signer, orderId: o.id, number: o.number };
  const isUsdc = o.currency === "USDC";
  const dispute = o.disputes.find((d) => d.status === "OPEN");
  const incomplete = o.lines.some((l) => l.qtyReceived < l.qtyOrdered);
  const paid = state === "Settled" || state === "PartiallySettled";
  const sentAuthorization = !state && e.live;
  const canDispute = (state === "Confirmed" && !past(e.terms?.shippingDeadline)) || (state === "Shipped" && !past(e.terms?.inspectionDeadline));
  /** described in StockAI only: the resolver cannot decide anything yet */
  const disputeWaits = canDispute && dispute !== undefined;

  return (
    <section className="app-card mt-6" aria-label={t("escrow.title")}>
      <div className="card-head">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="card-title">{t("escrow.title")}</h2>
          <span className={`badge badge-${ESCROW_TONE[state ?? "None"]}`} data-testid="escrow-state">{t(ESCROW_LABEL[state ?? "None"]!)}</span>
        </div>
        {e.configured && e.vault && <SyncButton storeId={storeId} />}
      </div>
      <div className="grid gap-6 px-5 py-5 sm:px-6 lg:grid-cols-2">
        <div className="space-y-5">
          <dl className="space-y-3 text-[13.5px]">
            <div className="flex justify-between gap-4"><dt className="text-muted">{t("escrow.amount")}</dt><dd className="num font-[620]">{fmt.money(e.terms?.amountMinor ?? o.totalMinor, e.terms ? "USDC" : o.currency)}</dd></div>
            <div><dt className="text-muted">{t("escrow.supplierWallet")}</dt><dd className="mt-1">{e.supplierWallet ? <ChainRef value={e.supplierWallet.address} explorerUrl={e.supplierWallet.explorerUrl} /> : <span className="text-[13px]">{t("escrow.noWallet")}</span>}</dd></div>
            {state && e.state!.releasedMinor !== "0" && <div className="flex justify-between gap-4"><dt className="text-muted">{t("wallet.toSupplier")}</dt><dd className="num">{usdc(e.state!.releasedMinor)}</dd></div>}
            {state && e.state!.refundedMinor !== "0" && <div className="flex justify-between gap-4"><dt className="text-muted">{t("wallet.backToVault")}</dt><dd className="num">{usdc(e.state!.refundedMinor)}</dd></div>}
            {e.terms && e.live && (
              <div className="border-t border-line-soft pt-3">
                <dt className="mb-2 text-muted">{t("escrow.deadlines")}</dt>
                <dd className="space-y-1.5 text-[13px]">
                  {([["wallet.validUntil", e.terms.authorizationExpiry], ["wallet.confirmBy", e.terms.confirmationDeadline], ["wallet.shipBy", e.terms.shippingDeadline], ["wallet.inspectBy", e.terms.inspectionDeadline]] as const).map(([k, v]) => (
                    <p key={k} className="flex justify-between gap-4"><span className="text-subtle">{t(k)}</span><span>{fmt.dateTime(v)}</span></p>
                  ))}
                </dd>
              </div>
            )}
          </dl>

          <div className="space-y-3 border-t border-line-soft pt-4">
            <p className="text-[13.5px] leading-relaxed" data-testid="escrow-next">{next()}</p>
            {e.vault?.frozen && <p className="alert-error">{t("treasury.frozen")}</p>}
            {base && e.configured && !paid && <div className="flex flex-wrap gap-2">{buttons()}</div>}
            {!e.canManage && e.vault && <p className="hint">{t("escrow.onlyOwner")}</p>}
          </div>
        </div>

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
    </section>
  );

  function next(): React.ReactNode {
    if (!e.configured) return t("treasury.notConfiguredBody");
    if (!isUsdc) return t("escrow.notUsdc");
    if (!e.vault) return <>{t("escrow.noVault")} <Link className="text-primary hover:underline" href="/app/treasury">{t("escrow.openTreasury")}</Link></>;
    if (paid) return state === "Settled" ? t("escrow.releasedTo", { amount: usdc(e.state!.releasedMinor) }) : `${t("escrow.releasedTo", { amount: usdc(e.state!.releasedMinor) })} · ${t("escrow.returnedTo", { amount: usdc(e.state!.refundedMinor) })}`;
    if (state === "Refunded" && !e.canAuthorize) return t("escrow.returnedTo", { amount: usdc(e.state!.refundedMinor) });
    if (e.canAuthorize) {
      if (!e.supplierWallet || !e.supplierWallet.allowed) return <>{t(e.supplierWallet ? "escrow.walletNotAllowed" : "escrow.noWallet")} <Link className="text-primary hover:underline" href={`/app/suppliers/${o.supplier.id}`}>{t("escrow.openSupplier")}</Link></>;
      return t("wallet.note.AUTHORIZE_ORDER");
    }
    if (sentAuthorization || state === "Authorized") return t("escrow.workerPending");
    if (state === "Funded") return t("escrow.waitConfirm");
    if (disputeWaits) return t("escrow.disputeNotOnChain");
    if (state === "Confirmed") return t("escrow.waitShip");
    if (state === "Shipped") return o.receipts.length === 0 ? t("escrow.waitAccept") : t(incomplete ? "escrow.acceptShort" : "wallet.note.ACCEPT_RECEIPT");
    if (state === "Disputed") return t("escrow.inDispute", { at: fmt.dateTime(e.state!.settlementFrom) });
    return t("escrow.waitSupplier");
  }

  function buttons(): React.ReactNode {
    if (e.canAuthorize) return isUsdc && e.vault && e.supplierWallet?.allowed ? <AuthorizeOrder {...base!} again={state !== null} /> : null;
    const goods = o.receipts.length > 0;
    const inspectionOver = past(e.terms?.inspectionDeadline);
    return (
      <>
        {state === "Shipped" && !inspectionOver && <EscrowStep {...base!} kind="ACCEPT_RECEIPT" disabled={!goods || dispute !== undefined} warning={incomplete ? t("escrow.acceptShort") : undefined} />}
        {state === "Shipped" && inspectionOver && <EscrowStep {...base!} kind="ESCALATE_OVERDUE" />}
        {((state === "Funded" && past(e.terms?.confirmationDeadline)) || (state === "Confirmed" && past(e.terms?.shippingDeadline))) && <EscrowStep {...base!} kind="REFUND_EXPIRED" />}
        {state === "Authorized" && <EscrowStep {...base!} kind="REVOKE_ORDER" />}
        {canDispute && dispute && <EscrowStep {...base!} kind="OPEN_DISPUTE" />}
        {e.cancelWanted ? <EscrowStep {...base!} kind="ACCEPT_CANCEL" /> : ["Funded", "Confirmed", "Shipped"].includes(state ?? "") && <EscrowStep {...base!} kind="PROPOSE_CANCEL" />}
        {state === "Disputed" && past(e.state!.settlementFrom ?? undefined) && <ProposeSplit {...base!} totalMinor={e.terms!.amountMinor} />}
        {state === "Shipped" && !inspectionOver && !goods && <p className="hint w-full">{t("escrow.acceptNeedsReceipt")}</p>}
        {state === "Shipped" && !inspectionOver && dispute && <p className="hint w-full">{t("escrow.payDisputed")}</p>}
        {canDispute && !dispute && <p className="hint w-full">{t("escrow.disputeFirst")}</p>}
      </>
    );
  }
}
