"use client";

import { useRouter } from "next/navigation";
import type { StoreDto } from "@/lib/server/services/stores";

export function StoreSwitcher({ stores, activeId }: { stores: StoreDto[]; activeId: string }) {
  const router = useRouter();
  async function change(id: string) {
    const f = new FormData();
    f.set("storeId", id);
    await fetch("/app/switch", { method: "POST", body: f, credentials: "same-origin" });
    router.refresh();
  }
  return (
    <div>
      <label htmlFor="store-switch" className="sr-only">
        Chọn cửa hàng
      </label>
      <select id="store-switch" className="input h-10 text-[14px] font-[550]" value={activeId} onChange={(e) => change(e.target.value)}>
        {stores.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </div>
  );
}
