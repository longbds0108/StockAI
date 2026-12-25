import { getI18n } from "@/lib/i18n/server";
import { KIND_LABEL, OPERATION_LABEL, OPERATION_TONE, outcomeKey } from "@/lib/i18n/chain";
import type { OperationDto } from "@/lib/server/services/escrow";
import { ChainRef } from "./Address";
import { OperationButtons } from "./VaultActions";

/** Requested signatures and worker transactions, newest first. A hash is shown only when the chain gave one. */
export async function OperationList({ storeId, items, canManage }: { storeId: string; items: OperationDto[]; canManage: boolean }) {
  const { t, fmt } = await getI18n();
  if (items.length === 0) return <p className="text-[13px] text-muted">{t("treasury.historyEmpty")}</p>;
  return (
    <ul className="divide-y divide-line-soft">
      {items.map((o) => (
        <li key={o.id} className="py-3 text-[13px] first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-[580]">{t(KIND_LABEL[o.kind] ?? o.kind)}</span>
            {o.orderNumber && <span className="text-muted">{o.orderNumber}</span>}
            {"amount" in o.action && <span className="num">{fmt.money(o.action.amount, "USDC")}</span>}
            <span className={`badge badge-${OPERATION_TONE[o.state] ?? "neutral"}`}>{t(OPERATION_LABEL[o.state] ?? o.state)}</span>
            <span className="text-[12px] text-subtle">{fmt.dateTime(o.createdAt)}</span>
          </div>
          {o.error && o.state !== "CONFIRMED" && <p className="mt-1 text-[12.5px] text-muted">{t(outcomeKey(o.error))}</p>}
          {o.txHash && <p className="mt-1 flex flex-wrap items-center gap-1 text-[12px] text-muted">{t("treasury.transaction")} <ChainRef value={o.txHash} explorerUrl={o.explorerUrl} short /></p>}
          {canManage && o.signer === "OWNER" && <OperationButtons storeId={storeId} id={o.id} state={o.state} />}
        </li>
      ))}
    </ul>
  );
}
