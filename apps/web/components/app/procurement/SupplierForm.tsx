"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

export function SupplierForm({ storeId }: { storeId: string }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const str = (k: string) => String(fd.get(k) ?? "").trim() || null;
    const body = {
      name: String(fd.get("name") ?? "").trim(),
      phone: str("phone"),
      zalo: str("zalo"),
      preferredChannel: String(fd.get("preferredChannel") ?? "PHONE"),
      deliveryTerms: str("deliveryTerms"),
      notes: str("notes"),
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/suppliers`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    form.reset();
    toast("Đã thêm nhà cung cấp");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <ErrorBox error={error} />
      <Labeled id="s-name" label="Tên nhà cung cấp">
        <input id="s-name" name="name" required maxLength={120} className="input" placeholder="Ví dụ: Chợ đầu mối Bình Điền" />
      </Labeled>
      <div className="grid gap-4 sm:grid-cols-2">
        <Labeled id="s-phone" label="Số điện thoại" hint="Chỉ dùng để gọi. Không hiển thị cho nhà cung cấp.">
          <input id="s-phone" name="phone" inputMode="tel" maxLength={30} className="input" />
        </Labeled>
        <Labeled id="s-zalo" label="Zalo" hint="Số Zalo hoặc tên hiển thị. Có thể để trống.">
          <input id="s-zalo" name="zalo" maxLength={30} className="input" />
        </Labeled>
      </div>
      <Labeled id="s-channel" label="Kênh liên hệ ưu tiên">
        <select id="s-channel" name="preferredChannel" defaultValue="PHONE" className="input">
          <option value="PHONE">Gọi điện</option>
          <option value="ZALO">Zalo</option>
        </select>
      </Labeled>
      <Labeled id="s-terms" label="Điều kiện giao hàng">
        <input id="s-terms" name="deliveryTerms" maxLength={300} className="input" placeholder="Ví dụ: giao trong ngày, đơn tối thiểu 500.000 ₫" />
      </Labeled>
      <Labeled id="s-notes" label="Ghi chú">
        <textarea id="s-notes" name="notes" rows={2} maxLength={500} className="input" />
      </Labeled>
      <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
        {pending ? "Đang lưu…" : "Thêm nhà cung cấp"}
      </button>
    </form>
  );
}
