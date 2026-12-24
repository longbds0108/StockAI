"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Undo2 } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { errorText, formatQty } from "@/lib/i18n/vi";

/** Reverses one ledger row with a compensating entry. The original row stays in the history. */
export function CorrectMovementButton({ storeId, movementId, label, delta, unit }: { storeId: string; movementId: string; label: string; delta: number; unit: string }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return setError("Ghi lý do (ít nhất 3 ký tự).");
    setPending(true);
    setError(null);
    const body = { reason: reason.trim() };
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/inventory/movements/${movementId}/correct`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(errorText(r.error.code));
    toast("Đã ghi điều chỉnh");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button type="button" className="btn btn-quiet btn-sm" onClick={() => setOpen(true)}>
        <Undo2 size={14} /> Điều chỉnh
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Điều chỉnh biến động" description="Ghi một dòng đảo ngược. Dòng gốc vẫn giữ trong lịch sử." width="max-w-[440px]">
        <form onSubmit={submit} className="space-y-5" noValidate>
          <div className="rounded-lg bg-canvas p-4 text-[13px] ring-1 ring-line-soft">
            <p className="text-muted">Dòng cần đảo ngược</p>
            <p className="mt-0.5 font-[600] text-ink">
              {label}: <span className="num">{delta > 0 ? "+" : ""}{formatQty(delta)}</span> {unit}
            </p>
            <p className="mt-1 text-muted">
              Dòng điều chỉnh sẽ là <span className="num font-[600] text-ink">{-delta > 0 ? "+" : ""}{formatQty(-delta)}</span> {unit}.
            </p>
          </div>
          <div>
            <label htmlFor="corr-reason" className="label">Lý do</label>
            <input id="corr-reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: nhập nhầm 480 thay vì 48" autoFocus />
          </div>
          {error && <p className="alert-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary w-full" disabled={pending}>{pending ? "Đang lưu…" : "Ghi điều chỉnh"}</button>
        </form>
      </Drawer>
    </>
  );
}
