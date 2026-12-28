"use client";

import { Stepper } from "@/components/ui/Stepper";
import { useI18n } from "@/lib/i18n/client";
import type { View } from "./SupplierOrderView";

const STEPS = ["order", "held", "ship", "paid"] as const;

/** Where the supplier stands in the order: accept, prove the wallet (once per store), money held, deliver, get paid. */
export function SupplierSteps({ at, wallet }: { at: number; wallet: View["wallet"] }) {
  const { t } = useI18n();
  const steps: { key: "wallet" | (typeof STEPS)[number]; done: boolean; now: boolean }[] = STEPS.map((key, i) => ({ key, done: i < at, now: i === at }));
  if (wallet) {
    const asked = wallet === "NEEDED" && at === 1;
    if (asked) steps[1]!.now = false;
    steps.splice(1, 0, { key: "wallet", done: wallet === "PROVED", now: asked });
  }
  return (
    <div className="app-card px-5 py-4">
      <Stepper label={t("sup.steps")} items={steps.map((s) => ({ ...s, label: t(`sup.step.${s.key}`) }))} />
    </div>
  );
}
