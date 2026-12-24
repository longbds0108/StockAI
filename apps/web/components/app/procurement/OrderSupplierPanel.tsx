"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

type LinkInfo = { url: string; zaloText: string; expiresAt: string } | null;

/** Creates a one-time confirmation link (valid for chosen hours) and the Zalo text to copy. No paid API is used. */
export function SupplierLinkPanel({ storeId, orderId, hasLiveLink, flags }: { storeId: string; orderId: string; hasLiveLink: boolean; flags: { create: boolean; revoke: boolean } }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [info, setInfo] = useState<LinkInfo>(null);
  const [hours, setHours] = useState("168");

  async function create() {
    setBusy(true);
    setError(null);
    const r = await apiWrite<{ url: string; zaloText: string; expiresAt: string }>(
      "POST",
      `/api/v1/stores/${storeId}/orders/${orderId}/supplier-link`,
      { hours },
      { key: idem.keyFor(`link:${orderId}:${hours}:${Date.now()}`) },
    );
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setInfo(r.data);
    toast("Đã tạo liên kết. Sao chép và gửi cho nhà cung cấp.");
    router.refresh();
  }

  async function revoke() {
    setBusy(true);
    setError(null);
    const r = await apiWrite("DELETE", `/api/v1/stores/${storeId}/orders/${orderId}/supplier-link`, undefined, { key: idem.keyFor(`revoke:${orderId}:${Date.now()}`) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setInfo(null);
    toast("Đã thu hồi liên kết");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      {flags.create ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="sm:w-56">
            <Labeled id="link-hours" label="Hiệu lực liên kết">
              <select id="link-hours" className="input" value={hours} onChange={(e) => setHours(e.target.value)}>
                <option value="24">24 giờ</option>
                <option value="72">3 ngày</option>
                <option value="168">7 ngày</option>
              </select>
            </Labeled>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={create}>
            {busy ? "Đang tạo…" : hasLiveLink ? "Tạo liên kết mới (thay liên kết cũ)" : "Tạo liên kết xác nhận"}
          </button>
        </div>
      ) : null}
      {info ? (
        <div className="space-y-3 rounded-xl border border-line-soft p-4">
          <Labeled id="link-url" label="Liên kết cho nhà cung cấp" hint={`Hết hạn lúc ${new Date(info.expiresAt).toLocaleString("vi-VN")}. Chỉ hiển thị một lần.`}>
            <input id="link-url" readOnly value={info.url} className="input" onFocus={(e) => e.currentTarget.select()} />
          </Labeled>
          <Labeled id="link-zalo" label="Nội dung gửi qua Zalo">
            <textarea id="link-zalo" readOnly rows={8} value={info.zaloText} className="input font-mono text-[12.5px]" />
          </Labeled>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(info.zaloText).then(() => toast("Đã sao chép nội dung"))}>
            Sao chép nội dung Zalo
          </button>
        </div>
      ) : null}
      {flags.revoke && hasLiveLink ? (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={revoke}>
          Thu hồi liên kết đang dùng
        </button>
      ) : null}
    </div>
  );
}

/**
 * The owner records what the supplier said on the phone or Zalo. It is stored as OWNER_PHONE,
 * separate from an answer the supplier gave through the link.
 */
export function OwnerAnswerForm({ storeId, orderId }: { storeId: string; orderId: string }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = {
      decision: String(fd.get("decision") ?? "CONFIRMED"),
      reference: String(fd.get("reference") ?? "").trim(),
      note: String(fd.get("note") ?? "").trim() || null,
    };
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/orders/${orderId}/supplier-answer`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast("Đã ghi nhận câu trả lời của nhà cung cấp");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      <ErrorBox error={error} />
      <Labeled id="oa-decision" label="Nhà cung cấp trả lời">
        <select id="oa-decision" name="decision" className="input" defaultValue="CONFIRMED">
          <option value="CONFIRMED">Xác nhận đơn</option>
          <option value="REJECTED">Từ chối đơn</option>
        </select>
      </Labeled>
      <Labeled id="oa-ref" label="Ghi chú cuộc gọi hoặc tin nhắn" hint="Ví dụ: gọi 10:30, anh Hùng xác nhận.">
        <input id="oa-ref" name="reference" required minLength={3} maxLength={200} className="input" />
      </Labeled>
      <div className="sm:col-span-2">
        <button type="submit" disabled={busy} className="btn btn-ghost">
          {busy ? "Đang ghi…" : "Ghi nhận câu trả lời"}
        </button>
      </div>
    </form>
  );
}
