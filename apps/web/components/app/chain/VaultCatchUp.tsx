"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { checkOperation } from "@/lib/client/owner-wallet";
import { useI18n } from "@/lib/i18n/client";

const LONGEST_MS = 30_000;

/**
 * An action is confirmed, and the figures on the page are still from before it. Says so, asks the server again at
 * growing intervals, and reads the page again once the figures are there. Stands in the layout, so it goes on when the
 * owner opens another page, and a reload brings it back.
 */
export function VaultCatchUp({ storeId, operationId }: { storeId: string; operationId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    let wait = 2_000;
    let timer: ReturnType<typeof setTimeout>;
    async function ask() {
      if (document.visibilityState === "visible") {
        // an answer that does not come, or "too many requests", changes nothing about the action: asked again later
        const done = await checkOperation(storeId, operationId).then((op) => !op.vaultBehind, () => false);
        if (stopped) return;
        if (done) router.refresh();
        wait = Math.min(wait * 1.5, LONGEST_MS);
      }
      timer = setTimeout(ask, wait);
    }
    timer = setTimeout(ask, wait);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [router, storeId, operationId]);
  return (
    <p role="status" className="app-card mb-5 flex items-start gap-2.5 px-4 py-3 text-[13.5px]">
      <Loader2 size={17} className="mt-0.5 shrink-0 animate-spin text-primary" aria-hidden />
      {t("wallet.doneCopying")}
    </p>
  );
}
