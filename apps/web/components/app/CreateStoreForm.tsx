"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { STORE_CATEGORIES } from "@stockai/shared";
import { apiWrite, fieldErrors, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { CATEGORY_LABEL, errorText } from "@/lib/i18n/vi";

export function CreateStoreForm({ arcEnabled }: { arcEnabled: boolean }) {
  const router = useRouter();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: String(f.get("name") ?? ""), category: String(f.get("category")), mode: String(f.get("mode") ?? "WEB2_VND") };
    setPending(true);
    setError(null);
    const res = await apiWrite<{ id: string }>("POST", "/api/v1/stores", body, { key: idem.keyFor(JSON.stringify(body)) });
    if (!res.ok) {
      setError(res.error);
      setPending(false);
      return;
    }
    const sw = new FormData();
    sw.set("storeId", res.data.id);
    await fetch("/app/switch", { method: "POST", body: sw, credentials: "same-origin" });
    router.replace("/app/dashboard");
    router.refresh();
  }

  const fe = fieldErrors(error ?? undefined);
  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-5" noValidate>
      {error && (
        <p role="alert" className="alert-error">
          {errorText(error.code)}
        </p>
      )}
      <div>
        <label htmlFor="name" className="label">
          Tên cửa hàng
        </label>
        <input id="name" name="name" required maxLength={80} className="input" placeholder="Tạp hóa Minh An" aria-invalid={fe.name || undefined} />
        {fe.name && <p className="field-error">Nhập tên cửa hàng (tối đa 80 ký tự).</p>}
      </div>
      <div>
        <label htmlFor="category" className="label">
          Loại hình
        </label>
        <select id="category" name="category" className="input" defaultValue="GROCERY">
          {STORE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
      <fieldset>
        <legend className="label">Chế độ</legend>
        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3.5 has-[:checked]:border-primary has-[:checked]:bg-blush/50">
            <input type="radio" name="mode" value="WEB2_VND" defaultChecked className="mt-1 accent-[#f4512c]" />
            <span>
              <span className="block text-[15px] font-[550]">Cửa hàng (VND)</span>
              <span className="block text-[13px] text-muted">Quản lý hàng, đơn nhập và công nợ. Không cần ví.</span>
            </span>
          </label>
          {arcEnabled && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3.5 has-[:checked]:border-primary has-[:checked]:bg-blush/50">
              <input type="radio" name="mode" value="ARC_TESTNET" className="mt-1 accent-[#f4512c]" />
              <span>
                <span className="block text-[15px] font-[550]">Demo Arc Testnet</span>
                <span className="block text-[13px] text-muted">Môi trường thử nghiệm với USDC test, không phải tiền thật.</span>
              </span>
            </label>
          )}
        </div>
      </fieldset>
      <button type="submit" disabled={pending} className="btn btn-primary w-full disabled:opacity-60">
        {pending ? "Đang tạo…" : "Tạo cửa hàng"}
      </button>
    </form>
  );
}
