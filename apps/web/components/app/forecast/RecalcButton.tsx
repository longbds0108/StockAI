"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { apiWrite, type ApiError } from "@/lib/client/api";

type RunState = { id: string; status: string } | null;

/**
 * Queues a manual recalculation, then polls the run until the worker finishes it.
 * Each click is one intent with its own Idempotency-Key; the server reuses an active run anyway.
 */
export function RecalcButton({ storeId, active, label = "Tính lại dự báo" }: { storeId: string; active: RunState; label?: string }) {
  const router = useRouter();
  const [run, setRun] = useState<RunState>(active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  // keep the poll going after a reload when a run is still queued or running
  useEffect(() => {
    if (!run || run.status === "DONE" || run.status === "FAILED") return;
    let cancelled = false;
    const t = setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/stores/${storeId}/forecast/runs/${run.id}`, { credentials: "same-origin" });
        const json = await res.json().catch(() => null);
        if (cancelled || !json?.data) return;
        const status: string = json.data.status;
        if (status === "DONE" || status === "FAILED") {
          setRun({ id: run.id, status });
          if (status === "FAILED") setError({ code: json.data.errorCode ?? "FAILED", message: "Lần tính gần nhất không thành công. Hãy thử lại sau." });
          router.refresh();
        } else {
          setRun({ id: run.id, status });
        }
      } catch {
        /* network blip: try again on the next tick */
      }
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [run, storeId, router]);

  async function start() {
    setBusy(true);
    setError(null);
    const r = await apiWrite<{ runId: string; status: string }>(
      "POST",
      `/api/v1/stores/${storeId}/forecast/runs`,
      {},
      { key: crypto.randomUUID() },
    );
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setRun({ id: r.data.runId, status: r.data.status });
  }

  const working = run !== null && run.status !== "DONE" && run.status !== "FAILED";
  return (
    <div className="flex flex-col items-start gap-1.5 sm:items-end">
      <button type="button" className="btn btn-primary btn-sm" onClick={start} disabled={busy || working}>
        <RefreshCw size={16} className={working ? "animate-spin" : undefined} aria-hidden />
        {working ? "Đang tính…" : label}
      </button>
      <p role="status" className="text-[12px] text-muted">
        {working ? "Hệ thống đang tính lại. Trang sẽ cập nhật khi xong." : null}
      </p>
      {error && <p className="alert-error text-[13px]">{error.code === "RATE_LIMITED" ? "Bạn đã tính lại nhiều lần trong giờ này. Thử lại sau." : error.message}</p>}
    </div>
  );
}
