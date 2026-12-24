"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox } from "./shared";

export type OrderFlags = {
  submit: boolean;
  approve: boolean;
  reject: boolean;
  cancel: boolean;
  dispatch: boolean;
  review: boolean;
  resumeReview: boolean;
  close: boolean;
};

/**
 * Owner and staff transitions. The owner approves exactly the content they read: the server hash is echoed back,
 * and a changed order is refused (APPROVAL_STALE). Every write uses its own Idempotency-Key.
 */
export function OrderActions({
  storeId,
  orderId,
  version,
  revision,
  contentHash,
  flags,
}: {
  storeId: string;
  orderId: string;
  version: number;
  revision: number;
  contentHash: string;
  flags: OrderFlags;
}) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reason, setReason] = useState("");

  async function run(action: string, method: "POST", url: string, body: unknown, ifMatch?: number, done = "Đã cập nhật đơn") {
    setBusy(action);
    setError(null);
    const r = await apiWrite(method, url, body, { key: idem.keyFor(`${action}:${JSON.stringify(body)}`), ifMatch });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setReason("");
    toast(done);
    router.refresh();
  }

  const base = `/api/v1/stores/${storeId}/orders/${orderId}`;
  const anything = flags.submit || flags.approve || flags.reject || flags.cancel || flags.dispatch || flags.review || flags.resumeReview || flags.close;
  if (!anything) return null;

  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <div className="flex flex-wrap gap-2">
        {flags.submit ? (
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => run("submit", "POST", `${base}/submit`, {}, version, "Đã gửi chờ duyệt")}>
            {busy === "submit" ? "Đang gửi…" : "Gửi chủ cửa hàng duyệt"}
          </button>
        ) : null}
        {flags.approve ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => run("approve", "POST", `${base}/approve`, { revision, approvedHash: contentHash }, undefined, "Đã duyệt đơn")}
          >
            {busy === "approve" ? "Đang duyệt…" : "Duyệt đơn này"}
          </button>
        ) : null}
        {flags.dispatch ? (
          <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => run("dispatch", "POST", `${base}/dispatch`, {}, undefined, "Đã chuyển sang đang giao")}>
            Nhà cung cấp đã giao đi
          </button>
        ) : null}
        {flags.resumeReview ? (
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => run("resume", "POST", `${base}/resume`, {}, version, "Đã mở lại nhận hàng")}>
            Mở lại nhận hàng
          </button>
        ) : null}
      </div>

      {flags.reject || flags.cancel || flags.close || flags.review ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div>
            <label htmlFor="o-reason" className="label">
              Lý do (bắt buộc khi từ chối, hủy hoặc đưa vào kiểm tra lại; ghi chú khi đóng đơn)
            </label>
            <input id="o-reason" className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            {flags.reject ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null || reason.trim().length < 3}
                onClick={() => run("reject", "POST", `${base}/reject`, { reason: reason.trim() }, undefined, "Đã từ chối đơn")}
              >
                Từ chối
              </button>
            ) : null}
            {flags.cancel ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null || reason.trim().length < 3}
                onClick={() => run("cancel", "POST", `${base}/cancel`, { reason: reason.trim() }, version, "Đã hủy đơn")}
              >
                Hủy đơn
              </button>
            ) : null}
            {flags.review ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null || reason.trim().length < 3}
                onClick={() => run("review", "POST", `${base}/review`, { reason: reason.trim() }, version, "Đơn đã đưa vào kiểm tra lại. Chưa nhận thêm hàng.")}
              >
                Đưa vào kiểm tra lại
              </button>
            ) : null}
            {flags.close ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null}
                onClick={() => run("close", "POST", `${base}/close`, { note: reason.trim() || null }, undefined, "Đã đóng đơn. Phần thiếu được ghi nhận.")}
              >
                Đóng đơn (ghi nhận phần thiếu)
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
