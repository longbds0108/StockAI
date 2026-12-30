"use client";

import { useI18n } from "@/lib/i18n/client";
import Link from "@/components/ui/Link";
import { RotateCw, WifiOff } from "lucide-react";

/** Error recovery for workspace pages: say what happened, offer retry, never a blank screen. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div className="app-card mx-auto mt-6 max-w-lg">
      <div className="flex flex-col items-center px-6 py-12 text-center">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-danger-bg text-danger">
          <WifiOff size={20} />
        </span>
        <h1 className="mt-4 text-[17px] font-[640]">{offline ? t("error.noNetworkConnection") : t("error.thisPageCouldNotBeLoaded")}</h1>
        <p className="mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-muted">
          {offline ? t("error.checkYourWiFiOrMobile") : t("error.somethingWentWrongWhileLoadingData")}
        </p>
        {error.digest && <p className="mt-2 font-mono text-[11px] text-subtle">{t("error.errorCode", { digest: error.digest })}</p>}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <button onClick={reset} className="btn btn-primary">
            <RotateCw size={16} />{" "}{t("error.tryAgain")}
          </button>
          <Link href="/app/dashboard" className="btn btn-ghost">
            {t("common.backToOverview")}
          </Link>
        </div>
      </div>
    </div>
  );
}
