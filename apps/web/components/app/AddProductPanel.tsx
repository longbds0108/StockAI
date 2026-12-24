"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { ProductForm } from "./ProductForm";

export function AddProductPanel({ storeId }: { storeId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className="btn btn-primary btn-sm">
        <Plus size={16} /> Thêm sản phẩm
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/30 sm:items-center" role="dialog" aria-modal="true" aria-label="Thêm sản phẩm">
          <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-7">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-[19px] font-[620]">Thêm sản phẩm</h2>
              <button onClick={() => setOpen(false)} aria-label="Đóng" className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-surface">
                <X size={20} />
              </button>
            </div>
            <ProductForm storeId={storeId} canEdit onDone={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
