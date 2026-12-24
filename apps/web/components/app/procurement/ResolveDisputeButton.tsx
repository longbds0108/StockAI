"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

export function ResolveDisputeButton({ storeId, disputeId }: { storeId: string; disputeId: string }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function resolve() {
    const body = { resolutionNote: note.trim() };
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/disputes/${disputeId}/resolve`, body, { key: idem.keyFor(`${disputeId}:${JSON.stringify(body)}`) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast("Đã đánh dấu tranh chấp là đã xử lý");
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      <Labeled id={`res-${disputeId}`} label="Kết quả xử lý">
        <input id={`res-${disputeId}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="input" />
      </Labeled>
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy || note.trim().length < 3} onClick={resolve}>
        {busy ? "Đang lưu…" : "Đánh dấu đã xử lý"}
      </button>
    </div>
  );
}
