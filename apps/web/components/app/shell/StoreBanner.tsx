"use client";

import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { useSwitchStore } from "./switch-store";
import type { ShellStore } from "./Header";

/** Says at all times which kind of store is open: the sample store, with the way out of it, or a real one that works with test USDC. */
export function StoreBanner({ store, stores }: { store: ShellStore; stores: ShellStore[] }) {
  const { t } = useI18n();
  const change = useSwitchStore(store.id);
  if (store.isSynthetic) {
    const own = stores.find((s) => !s.isSynthetic);
    const link = "font-[640] underline underline-offset-2 hover:no-underline";
    return (
      <div data-testid="store-banner" className="border-t border-line-soft bg-warning-bg px-4 py-1.5 text-center text-[12px] text-warning-ink sm:px-6">
        <FlaskConical size={13} className="mr-1 inline -translate-y-px" aria-hidden /><b className="font-[640]">{t("banner.sample")}</b> {t("banner.sampleWhy")}{" "}
        {own ? <button type="button" className={link} onClick={() => void change(own.id)}>{t("banner.toOwn", { name: own.name })}</button> : <Link href="/onboarding" className={link}>{t("banner.createOwn")}</Link>}
      </div>
    );
  }
  if (store.mode !== "ARC_TESTNET") return null;
  return <div data-testid="store-banner" className="border-t border-line-soft bg-canvas px-4 py-1.5 text-center text-[12px] text-muted sm:px-6">{t("banner.testMoney")}</div>;
}
