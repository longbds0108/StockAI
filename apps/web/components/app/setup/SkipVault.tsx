"use client";

import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/client";

/** "Later": remembered in this browser only. The step stays open in the guide and can be done at any time. */
export function SkipVault({ storeId, cookie, skipped }: { storeId: string; cookie: string; skipped: string }) {
  const { t } = useI18n();
  const router = useRouter();
  function skip() {
    const ids = [...new Set([storeId, ...skipped.split(",").filter(Boolean)])].slice(0, 10);
    document.cookie = `${cookie}=${ids.join(",")}; path=/; max-age=31536000; samesite=lax`;
    router.push("/app/setup");
    router.refresh();
  }
  return <button type="button" className="btn btn-quiet" onClick={skip}>{t("setup.skipVault")}</button>;
}
