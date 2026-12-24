"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { ProductForm } from "./ProductForm";

export function AddProductPanel({ storeId, defaultOpen = false }: { storeId: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();

  function close() {
    setOpen(false);
    if (params.get("new")) {
      const next = new URLSearchParams(params);
      next.delete("new");
      const q = next.toString();
      router.replace(q ? `${path}?${q}` : path, { scroll: false });
    }
  }

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn btn-primary">
        <Plus size={16} /> Thêm sản phẩm
      </button>
      <Drawer open={open} onClose={close} title="Thêm sản phẩm" description="Chỉ cần tên, mã SKU và đơn vị bán. Các ô khác có thể bổ sung sau.">
        <ProductForm storeId={storeId} canEdit stickyActions onDone={close} />
      </Drawer>
    </>
  );
}
