"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { ProductForm } from "./ProductForm";

export function AddProductPanel({ storeId, defaultOpen = false, defaultBarcode, tone = "primary" }: { storeId: string; tone?: "primary" | "ghost"; defaultOpen?: boolean; defaultBarcode?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();

  function close() {
    setOpen(false);
    if (params.get("new") || params.get("barcode")) {
      const next = new URLSearchParams(params);
      next.delete("new");
      next.delete("barcode");
      const q = next.toString();
      router.replace(q ? `${path}?${q}` : path, { scroll: false });
    }
  }

  return (
    <>
      <button onClick={() => setOpen(true)} className={`btn btn-${tone}`}>
        <Plus size={16} />{" "}{t("common.addProduct")}
      </button>
      <Drawer open={open} onClose={close} title={t("common.addProduct")} description={t("common.youOnlyNeedANameAn")}>
        <ProductForm storeId={storeId} canEdit stickyActions onDone={close} initialBarcode={defaultBarcode} />
      </Drawer>
    </>
  );
}
