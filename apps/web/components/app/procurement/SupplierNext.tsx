"use client";

import { useI18n } from "@/lib/i18n/client";
import type { View } from "./SupplierOrderView";

const GOODS_IN = ["PARTIALLY_RECEIVED", "RECEIVED", "NEEDS_REVIEW", "CLOSED"];
export type Next = Pick<View, "holdsFirst" | "wallet"> & { order: Pick<View["order"], "status"> };

/** What happens after the supplier said yes, as long as no money is held. The wallet is proved through a link of its own, never through this page (ADR-006 section 7). */
export function SupplierNext({ holdsFirst, wallet, order }: Next) {
  const { t } = useI18n();
  if (!holdsFirst) return <p>{t("sup.nextShip")}</p>;
  if (wallet === null) return <p>{t("sup.nextHeld")}</p>;
  // the store counted goods in although it never set the money aside: "do not send" would be too late and wrong
  const received = GOODS_IN.includes(order.status);
  return (
    <>
      {received && <p className="font-[600]">{t("sup.receivedNotHeld")}</p>}
      {wallet === "NEEDED" ? (
        <>
          <p className="font-[600]">{t("sup.nextWallet")}</p>
          <p>{t("sup.askWallet", { button: t("swallet.request") })}</p>
          {!received && <p>{t("sup.thenHeld")}</p>}
        </>
      ) : (
        <>
          <p>{t("sup.walletProved")}</p>
          {!received && <p>{t("sup.nextHeld")}</p>}
        </>
      )}
    </>
  );
}
