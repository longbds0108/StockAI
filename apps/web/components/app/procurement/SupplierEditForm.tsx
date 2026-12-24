"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { CHANNEL_LABEL } from "@/lib/i18n/procurement";
import { ErrorBox, Labeled } from "./shared";

export type SupplierEditable = {
  id: string;
  name: string;
  phone: string | null;
  zalo: string | null;
  preferredChannel: string;
  deliveryTerms: string | null;
  notes: string | null;
  status: string;
  trusted: boolean;
  version: number;
};

/** Edit a supplier's details. The version is sent as If-Match: a change made elsewhere is refused, not overwritten. */
export function SupplierEditForm({ storeId, supplier }: { storeId: string; supplier: SupplierEditable }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const str = (k: string) => String(fd.get(k) ?? "").trim() || null;
    const body = {
      name: String(fd.get("name") ?? "").trim(),
      phone: str("phone"),
      zalo: str("zalo"),
      preferredChannel: String(fd.get("preferredChannel") ?? "PHONE") as "PHONE" | "ZALO",
      deliveryTerms: str("deliveryTerms"),
      notes: str("notes"),
      status: (String(fd.get("status") ?? "ACTIVE") as "ACTIVE" | "INACTIVE"),
      trusted: fd.get("trusted") === "on",
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("PATCH", `/api/v1/stores/${storeId}/suppliers/${supplier.id}`, body, {
      key: idem.keyFor(JSON.stringify(body)),
      ifMatch: supplier.version,
    });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast("Đã lưu thông tin nhà cung cấp");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      <ErrorBox error={error} />
      <Labeled id="se-name" label="Tên nhà cung cấp">
        <input id="se-name" name="name" required maxLength={120} defaultValue={supplier.name} className="input" />
      </Labeled>
      <Labeled id="se-phone" label="Số điện thoại">
        <input id="se-phone" name="phone" maxLength={30} defaultValue={supplier.phone ?? ""} className="input" />
      </Labeled>
      <Labeled id="se-zalo" label="Zalo">
        <input id="se-zalo" name="zalo" maxLength={30} defaultValue={supplier.zalo ?? ""} className="input" />
      </Labeled>
      <Labeled id="se-channel" label="Kênh liên hệ ưu tiên">
        <select id="se-channel" name="preferredChannel" defaultValue={supplier.preferredChannel} className="input">
          {Object.entries(CHANNEL_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </Labeled>
      <Labeled id="se-terms" label="Điều kiện giao hàng">
        <input id="se-terms" name="deliveryTerms" maxLength={300} defaultValue={supplier.deliveryTerms ?? ""} className="input" />
      </Labeled>
      <Labeled id="se-status" label="Trạng thái">
        <select id="se-status" name="status" defaultValue={supplier.status} className="input">
          <option value="ACTIVE">Đang hợp tác</option>
          <option value="INACTIVE">Ngừng hợp tác (không tạo đơn mới)</option>
        </select>
      </Labeled>
      <Labeled id="se-notes" label="Ghi chú nội bộ">
        <input id="se-notes" name="notes" maxLength={500} defaultValue={supplier.notes ?? ""} className="input" />
      </Labeled>
      <label className="flex items-center gap-2 self-end text-[13px]">
        <input type="checkbox" name="trusted" defaultChecked={supplier.trusted} />
        Đánh dấu tin dùng (chủ cửa hàng tự quyết định; điểm tin cậy vẫn tính theo lịch sử)
      </label>
      <div className="sm:col-span-2">
        <button type="submit" disabled={pending} className="btn btn-ghost">
          {pending ? "Đang lưu…" : "Lưu thông tin"}
        </button>
      </div>
    </form>
  );
}
