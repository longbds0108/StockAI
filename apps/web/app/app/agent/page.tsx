import { getI18n, pageTitle } from "@/lib/i18n/server";
import { Bot } from "lucide-react";
import { CompanionSwitch } from "@/components/app/companion/CompanionSwitch";
import { AssistantChat } from "@/components/app/assistant/AssistantChat";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { assistantMode } from "@/lib/server/env";
import { requireStoreAccess } from "@/lib/server/permissions/access";

export const generateMetadata = pageTitle("assistant.aiAssistantPageTitle");

export default async function AgentPage() {
  const { t, language } = await getI18n();
  const { actor, store } = await getAppContext();
  await requireStoreAccess(actor, store.id, "forecast.read");
  const mode = assistantMode();
  return (
    <>
      <PageHeader title={t("common.aiAssistant")} subtitle={t("assistant.askAboutStockForecastsAndPurchase")} />
      {mode ? (
        // a new store starts a new chat, and so does another language: old answers cannot be translated
        <AssistantChat key={`${store.id} ${language}`} storeId={store.id} isMock={mode === "mock"} />
      ) : (
        <div className="app-card">
          <EmptyState icon={Bot} title={t("assistant.theAiAssistantIsNotTurned")}>
            {t("assistant.thisServerHasNoDeepseekKey")}
          </EmptyState>
        </div>
      )}
      <CompanionSwitch />
    </>
  );
}
