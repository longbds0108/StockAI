import { redirect } from "next/navigation";
import { Logo } from "@/components/marketing/Logo";
import { CreateStoreForm } from "@/components/app/CreateStoreForm";
import { getActor } from "@/lib/server/auth/actor";
import { getEnv } from "@/lib/server/env";
import { listMyStores } from "@/lib/server/services/stores";

export const metadata = { title: "Tạo cửa hàng · StockAI" };

export default async function OnboardingPage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const stores = await listMyStores(actor);

  return (
    <div lang="vi" className="app-ui min-h-dvh bg-canvas px-5 py-10">
      <div className="mx-auto max-w-[520px]">
        <Logo />
        <div className="app-card mt-8 p-7 sm:p-8">
          <p className="text-[13px] font-[600] text-primary">Bước 1 / 2</p>
          <h1 className="heading mt-1 text-[1.75rem]">Tạo cửa hàng của bạn</h1>
          <p className="mt-2 text-[15px] text-muted">
            Bạn sẽ là chủ cửa hàng. Sau đó, thêm khoảng 20 sản phẩm bán chạy để bắt đầu.
          </p>
          <CreateStoreForm arcEnabled={getEnv().ENABLE_ARC_TESTNET} />
        </div>
        {stores.length > 0 && (
          <a href="/app/dashboard" className="mt-5 block text-center text-[14px] text-muted hover:text-ink">
            Quay lại cửa hàng hiện có
          </a>
        )}
      </div>
    </div>
  );
}
