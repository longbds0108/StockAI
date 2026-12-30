"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { Link2 } from "lucide-react";
import { SupplierWalletSwitch } from "@/components/app/chain/VaultActions";
import { ChainRef } from "@/components/app/chain/Address";
import { AutoRefresh } from "@/components/ui/AutoRefresh";
import { SendText } from "@/components/ui/SendText";
import { apiWrite, type ApiError } from "@/lib/client/api";
import type { OwnerSigner } from "@/lib/client/owner-wallet";
import { useI18n } from "@/lib/i18n/client";
import { ErrorBox, Labeled } from "./shared";

type Wallet = { id: string; address: string; status: string; allowed: boolean };

/** Asks the supplier to prove their wallet: a link for one use, sent by the owner like any message. */
export function SupplierWalletRequest({ storeId, supplierId, tone = "primary" }: { storeId: string; supplierId: string; tone?: "primary" | "ghost" }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [link, setLink] = useState<{ url: string; text: string; expiresAt: string } | null>(null);
  async function ask() {
    setBusy(true);
    setError(null);
    const r = await apiWrite<{ url: string; text: string; expiresAt: string }>("POST", `/api/v1/stores/${storeId}/suppliers/${supplierId}/wallet-request`, {}, { key: crypto.randomUUID() });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setLink(r.data);
    router.refresh();
  }
  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      {link && <AutoRefresh seconds={20} />}
      <p className="text-[13px] leading-relaxed text-muted">{t("swallet.requestHint")}</p>
      {!link && <button type="button" className={`btn btn-${tone}`} disabled={busy} onClick={ask}><Link2 size={16} />{t("swallet.request")}</button>}
      {link && (
        <div className="space-y-4 rounded-xl border border-line-soft bg-white p-4">
          <p className="text-[14px] font-[600]">{t("link.sendNow")}</p>
          <SendText text={link.text} subject={t("swallet.title")} />
          <Labeled id="wallet-link" label={t("swallet.linkLabel")} hint={t("swallet.linkHint", { at: fmt.dateTime(link.expiresAt) })}>
            <input id="wallet-link" readOnly value={link.url} className="input" onFocus={(e) => e.currentTarget.select()} />
          </Labeled>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={ask}>{t("orders.createANewLinkReplacesThe")}</button>
        </div>
      )}
    </div>
  );
}

/** Where the supplier gets paid on Arc Testnet: proved by their signature, then allowed by the owner's. */
export function SupplierWallets({ storeId, supplierId, wallets, signer, canRequest }: { storeId: string; supplierId: string; wallets: Wallet[]; signer: OwnerSigner | null; canRequest: boolean }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted">{t("swallet.hint")}</p>
      {wallets.length === 0 && <p className="text-[13px]">{t("swallet.none")}</p>}
      <ul className="divide-y divide-line-soft">
        {wallets.map((w) => (
          <li key={w.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <ChainRef value={w.address} explorerUrl={null} />
              <p className="mt-1 flex flex-wrap gap-2"><span className={`badge badge-${w.status === "VERIFIED" ? "success" : "neutral"}`}>{t(w.status === "VERIFIED" ? "treasury.proved" : "treasury.notProved")}</span>{w.allowed && <span className="badge badge-success">{t("treasury.allowedByVault")}</span>}</p>
            </div>
            {signer && <SupplierWalletSwitch key={String(w.allowed)} signer={signer} wallet={w} />}
          </li>
        ))}
      </ul>
      {canRequest && <SupplierWalletRequest storeId={storeId} supplierId={supplierId} tone="ghost" />}
    </div>
  );
}
