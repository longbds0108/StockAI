"use client";

import { useI18n } from "@/lib/i18n/client";
import { saveCompanionSetting, useCompanionSetting } from "./setting";

/** On the assistant's own page: brings the companion back after it was hidden. */
export function CompanionSwitch() {
  const { t } = useI18n();
  if (useCompanionSetting() !== "hidden") return null;
  return (
    <p className="mt-4 flex flex-wrap items-center gap-3 text-[13.5px] text-muted">
      {t("companion.hiddenNote")}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => saveCompanionSetting("corner")}>
        {t("companion.show")}
      </button>
    </p>
  );
}
