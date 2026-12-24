"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Keyboard, RotateCcw, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { apiWrite } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/vi";

type Action = "retry" | "manual" | "discard";
const DONE: Record<Action, string> = { retry: "Đã xếp lịch đọc lại", manual: "Đã mở bản nhập tay", discard: "Đã bỏ chứng từ" };

/** Recovery actions for a document: read again, type it in by hand, or set it aside. */
export function DocumentActions({ storeId, documentId, actions }: { storeId: string; documentId: string; actions: Action[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askDiscard, setAskDiscard] = useState(false);

  async function run(a: Action) {
    setPending(a);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/documents/${documentId}/${a}`, {}, { key: crypto.randomUUID() });
    setPending(null);
    setAskDiscard(false);
    if (!r.ok) return setError(errorText(r.error.code));
    toast(DONE[a]);
    router.refresh();
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {actions.includes("retry") && (
          <button type="button" className="btn btn-primary btn-sm" disabled={pending !== null} onClick={() => void run("retry")}>
            <RotateCcw size={15} /> {pending === "retry" ? "Đang xếp lịch…" : "Đọc lại"}
          </button>
        )}
        {actions.includes("manual") && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending !== null} onClick={() => void run("manual")}>
            <Keyboard size={15} /> Nhập tay
          </button>
        )}
        {actions.includes("discard") && (
          <button type="button" className="btn btn-quiet btn-sm" disabled={pending !== null} onClick={() => setAskDiscard(true)}>
            <Trash2 size={15} /> Bỏ chứng từ
          </button>
        )}
      </div>
      {error && <p className="alert-error mt-3" role="alert">{error}</p>}
      <ConfirmDialog
        open={askDiscard}
        title="Bỏ chứng từ này?"
        confirmLabel="Bỏ chứng từ"
        tone="danger"
        pending={pending === "discard"}
        onConfirm={() => void run("discard")}
        onCancel={() => setAskDiscard(false)}
      >
        <p className="text-[13px] text-muted">Dùng khi ảnh chụp nhầm hoặc không phải hóa đơn. File vẫn được lưu để đối chiếu; tồn kho không thay đổi.</p>
      </ConfirmDialog>
    </div>
  );
}
