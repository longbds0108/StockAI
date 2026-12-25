import { Bot } from "lucide-react";
import { AssistantChat } from "@/components/app/assistant/AssistantChat";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { assistantMode } from "@/lib/server/env";
import { requireStoreAccess } from "@/lib/server/permissions/access";

export const metadata = { title: "Trợ lý AI · StockAI" };

export default async function AgentPage() {
  const { actor, store } = await getAppContext();
  await requireStoreAccess(actor, store.id, "forecast.read");
  const mode = assistantMode();
  return (
    <>
      <PageHeader title="Trợ lý AI" subtitle="Hỏi bằng tiếng Việt về tồn kho, dự báo và đơn nhập. Trợ lý chỉ đọc và giải thích, bạn là người quyết định." />
      {mode ? (
        // a new store starts a new chat
        <AssistantChat key={store.id} storeId={store.id} isMock={mode === "mock"} />
      ) : (
        <div className="app-card">
          <EmptyState icon={Bot} title="Trợ lý AI chưa được bật">
            Máy chủ này chưa có khóa DeepSeek. Dự báo và đề xuất nhập vẫn hoạt động bình thường.
          </EmptyState>
        </div>
      )}
    </>
  );
}
