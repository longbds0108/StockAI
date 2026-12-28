"use client";

import { Stepper } from "@/components/ui/Stepper";
import { useI18n } from "@/lib/i18n/client";

const STEPS = ["order", "held", "ship", "paid"] as const;
const WITH_WALLET = ["order", "wallet", "held", "ship", "paid"] as const;

/** Where the supplier stands in the order: accept, money held, deliver, get paid. The first time, they also prove their wallet before any money is held. */
export function SupplierSteps({ at, needsWallet }: { at: number; needsWallet: boolean }) {
  const { t } = useI18n();
  return (
    <div className="app-card px-5 py-4">
      <Stepper label={t("sup.steps")} items={(needsWallet ? WITH_WALLET : STEPS).map((s, i) => ({ key: s, label: t(`sup.step.${s}`), done: i < at, now: i === at }))} />
    </div>
  );
}
