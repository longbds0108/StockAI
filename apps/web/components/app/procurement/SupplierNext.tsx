"use client";

import { useI18n } from "@/lib/i18n/client";
import type { View } from "./SupplierOrderView";

/** What happens after the supplier said yes. The wallet is proved through a link of its own, never through this page (ADR-006 section 7). */
export function SupplierNext({ holdsFirst, needsWallet }: Pick<View, "holdsFirst" | "needsWallet">) {
  const { t } = useI18n();
  if (!needsWallet) return <p>{t(holdsFirst ? "sup.nextHeld" : "sup.nextShip")}</p>;
  return (
    <>
      <p className="font-[600]">{t("sup.nextWallet")}</p>
      <p>{t("sup.askWallet", { button: t("swallet.request") })}</p>
      <p>{t("sup.thenHeld")}</p>
    </>
  );
}
