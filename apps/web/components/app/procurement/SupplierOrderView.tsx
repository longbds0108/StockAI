"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { formatVnd, errorText } from "@/lib/i18n/vi";
import type { viewSupplierLink } from "@/lib/server/services/supplier-links";
import { SupplierAnswerForm } from "./SupplierAnswerForm";

type View = Awaited<ReturnType<typeof viewSupplierLink>>;
type State = { token: string; view?: View; code?: string };

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("vi-VN");
const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

/** The order a supplier link points at. The token comes from the URL fragment and is only ever sent in a header. */
export function SupplierOrderView() {
  // null while the server-rendered shell is shown
  const token = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => null);
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    if (token === null) return;
    let current = true;
    void (async () => {
      let next: State;
      try {
        const res = await fetch("/api/v1/supplier-links", { headers: { authorization: `Bearer ${token}` }, credentials: "omit", cache: "no-store" });
        const json = await res.json().catch(() => null);
        next = res.ok && json?.data ? { token, view: json.data as View } : { token, code: (json?.error?.code as string | undefined) ?? "INTERNAL" };
      } catch {
        next = { token, code: "NETWORK" };
      }
      if (current) setState(next);
    })();
    return () => {
      current = false;
    };
  }, [token]);

  if (token === null || state?.token !== token) {
    return (
      <main className="mx-auto max-w-xl px-5 py-16">
        <p role="status" className="text-[14px] text-muted">
          Đang mở đơn hàng…
        </p>
      </main>
    );
  }
  if (!state.view) {
    return (
      <main className="mx-auto max-w-xl px-5 py-16">
        <h1 className="text-[22px] font-[680]">Không mở được đơn</h1>
        <p role="alert" className="alert-error mt-4">
          {errorText(state.code ?? "INTERNAL")}
        </p>
      </main>
    );
  }

  const { view } = state;
  const o = view.order;
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-5 py-10">
      <header>
        <p className="text-[13px] text-muted">Từ {o.storeName}</p>
        <h1 className="mt-1 text-[24px] font-[680] tracking-[-0.02em]">Đơn {o.number}</h1>
        <p className="mt-1 text-[14px] text-muted">Gửi tới {o.supplierName}</p>
      </header>

      <section className="app-card overflow-x-auto p-4">
        <table className="data-table">
          <thead>
            <tr>
              <th>Sản phẩm</th>
              <th className="text-right">Số lượng</th>
              <th className="text-right">Đơn giá</th>
              <th className="text-right">Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            {o.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.productName}</td>
                <td className="text-right tabular-nums">
                  {l.qtyOrdered} {l.baseUnit}
                </td>
                <td className="text-right tabular-nums">{formatVnd(l.unitPriceVnd)}</td>
                <td className="text-right tabular-nums">{formatVnd(l.lineTotalVnd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="mt-4 grid grid-cols-2 gap-2 text-[13.5px]">
          <dt className="text-muted">Phí giao</dt>
          <dd className="text-right tabular-nums">{formatVnd(o.shippingFeeVnd)}</dd>
          <dt className="font-[620]">Tổng</dt>
          <dd className="text-right font-[620] tabular-nums">{formatVnd(o.totalVnd)}</dd>
          <dt className="text-muted">Ngày giao mong muốn</dt>
          <dd className="text-right">{fmtDate(o.expectedDeliveryDate)}</dd>
          <dt className="text-muted">Hạn giao</dt>
          <dd className="text-right">{new Date(o.deliveryDeadline).toLocaleString("vi-VN")}</dd>
        </dl>
      </section>

      {view.state === "ANSWERED" && view.answer ? (
        <p role="status" className="rounded-xl bg-primary-light p-4 text-[14px]">
          Bạn đã {view.answer.decision === "CONFIRMED" ? "xác nhận" : "từ chối"} đơn này lúc {new Date(view.answer.at).toLocaleString("vi-VN")}. Cảm ơn bạn.
        </p>
      ) : (
        <section className="app-card p-4">
          <SupplierAnswerForm token={token} />
        </section>
      )}
      <p className="text-[12px] text-subtle">Liên kết hết hạn lúc {new Date(o.expiresAt).toLocaleString("vi-VN")} hoặc sau khi bạn trả lời.</p>
    </main>
  );
}
