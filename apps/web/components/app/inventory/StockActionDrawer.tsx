"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, PackagePlus, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { errorText, formatQty } from "@/lib/i18n/vi";

export type StockItem = { productId: string; name: string; sku: string; baseUnit: string; onHand: number | null; version: number };
type Mode = "move" | "count";

const TYPES = [
  { key: "RECEIPT", label: "Nhập hàng", icon: ArrowDownToLine, sign: 1, hint: "Hàng đã nhận thực tế tại cửa hàng." },
  { key: "SALE", label: "Bán hàng", icon: ArrowUpFromLine, sign: -1, hint: "Tổng số đã bán, ví dụ cuối ngày." },
  { key: "SHRINKAGE", label: "Hao hụt", icon: Trash2, sign: -1, hint: "Hỏng, hết hạn, mất. Cần ghi lý do." },
  { key: "CUSTOMER_RETURN", label: "Khách trả", icon: Undo2, sign: 1, hint: "Khách trả lại hàng còn bán được." },
  { key: "SUPPLIER_RETURN", label: "Trả NCC", icon: RotateCcw, sign: -1, hint: "Trả hàng lại cho nhà cung cấp." },
] as const;
const OPENING = { key: "OPENING", label: "Tồn đầu", icon: PackagePlus, sign: 1, hint: "Số đang có trong cửa hàng khi bắt đầu dùng StockAI." } as const;

export function StockActionDrawer({
  storeId,
  item,
  mode,
  canMove,
  canCount,
  trigger,
}: {
  storeId: string;
  item: StockItem;
  mode: Mode;
  canMove: boolean;
  canCount: boolean;
  trigger: { label: string; className?: string; icon?: React.ReactNode };
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Mode>(mode);
  if (!canMove && !canCount) return null;
  const tabs = [canMove && "move", canCount && "count"].filter(Boolean) as Mode[];
  const active = tabs.includes(tab) ? tab : tabs[0]!;

  return (
    <>
      <button type="button" className={trigger.className ?? "btn btn-ghost btn-sm"} onClick={() => { setTab(mode); setOpen(true); }}>
        {trigger.icon}
        {trigger.label}
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title={item.name} description={`${item.sku} · Tồn hiện tại: ${item.onHand === null ? "chưa có" : `${formatQty(item.onHand)} ${item.baseUnit}`}`} width="max-w-[480px]">
        {tabs.length > 1 && (
          <nav className="segmented segmented-fill mb-5" aria-label="Loại thao tác">
            {tabs.map((t) => (
              <button key={t} type="button" aria-pressed={active === t} onClick={() => setTab(t)}>
                {t === "move" ? "Ghi biến động" : "Kiểm kê"}
              </button>
            ))}
          </nav>
        )}
        {active === "move" ? <MovementForm storeId={storeId} item={item} onDone={() => setOpen(false)} /> : <CountForm storeId={storeId} item={item} onDone={() => setOpen(false)} />}
      </Drawer>
    </>
  );
}

function MovementForm({ storeId, item, onDone }: { storeId: string; item: StockItem; onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const choices = item.onHand === null ? [OPENING, ...TYPES] : TYPES;
  const [type, setType] = useState<string>(choices[0]!.key);
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = choices.find((c) => c.key === type) ?? choices[0]!;
  const n = Number(qty);
  const valid = Number.isInteger(n) && n > 0;
  const after = valid ? (item.onHand ?? 0) + t.sign * n : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return setError("Nhập số lượng là số nguyên lớn hơn 0.");
    if (after !== null && after < 0) return setError(errorText("INSUFFICIENT_STOCK"));
    if (type === "SHRINKAGE" && !reason.trim()) return setError("Hao hụt cần ghi lý do.");
    setPending(true);
    setError(null);
    const body = { productId: item.productId, type, qty: n, ...(reason.trim() ? { reason: reason.trim() } : {}) };
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/inventory/movements`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error.code === "VALIDATION_FAILED" ? "Vui lòng kiểm tra lại số lượng và lý do." : errorText(r.error.code));
    idem.reset();
    toast(`Đã ghi ${t.label.toLowerCase()} ${formatQty(n)} ${item.baseUnit}`);
    router.refresh();
    onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <fieldset>
        <legend className="label">Loại biến động</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {choices.map((c) => (
            <label key={c.key} className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition-colors ${type === c.key ? "border-primary bg-primary-light text-primary-deep" : "border-line hover:border-subtle"}`}>
              <input type="radio" name="type" value={c.key} checked={type === c.key} onChange={() => setType(c.key)} className="sr-only" />
              <c.icon size={16} aria-hidden />
              <span className="font-[560]">{c.label}</span>
            </label>
          ))}
        </div>
        <p className="hint mt-2">{t.hint}</p>
      </fieldset>
      <div>
        <label htmlFor="mv-qty" className="label">Số lượng ({item.baseUnit})</label>
        <input id="mv-qty" inputMode="numeric" autoComplete="off" className="input num" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, ""))} placeholder="0" autoFocus />
        {after !== null && (
          <p className={`hint mt-1.5 ${after < 0 ? "!text-danger" : ""}`}>
            Tồn sau khi ghi: <span className="num font-[600] text-ink">{formatQty(after)}</span> {item.baseUnit}
          </p>
        )}
      </div>
      <div>
        <label htmlFor="mv-reason" className="label">Lý do {type === "SHRINKAGE" ? "" : <span className="text-subtle">(không bắt buộc)</span>}</label>
        <input id="mv-reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={type === "SHRINKAGE" ? "Ví dụ: 2 lon móp, hết hạn" : ""} />
      </div>
      {error && <p className="alert-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Đang ghi…" : `Ghi ${t.label.toLowerCase()}`}
      </button>
    </form>
  );
}

function CountForm({ storeId, item, onDone }: { storeId: string; item: StockItem; onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [counted, setCounted] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(counted);
  const valid = counted !== "" && Number.isInteger(n) && n >= 0;
  const diff = valid ? n - (item.onHand ?? 0) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return setError("Nhập số đếm được (0 trở lên).");
    setPending(true);
    setError(null);
    const body = { productId: item.productId, countedQty: n, expectedVersion: item.version };
    const r = await apiWrite<{ status: string }>("POST", `/api/v1/stores/${storeId}/inventory/counts`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) {
      if (r.error.code === "VERSION_CONFLICT") {
        router.refresh();
        return setError("Số tồn vừa được người khác cập nhật. Hãy đóng, mở lại và đếm lại để không ghi đè số mới.");
      }
      return setError(errorText(r.error.code));
    }
    idem.reset();
    toast(r.data.status === "NO_CHANGE" ? "Đã kiểm kê: khớp số tồn" : `Đã kiểm kê: ${formatQty(n)} ${item.baseUnit}`);
    router.refresh();
    onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div className="rounded-lg bg-canvas p-4 ring-1 ring-line-soft">
        <p className="text-[12.5px] text-muted">Số tồn trên hệ thống</p>
        <p className="num mt-0.5 text-[22px] font-[640] text-ink">{item.onHand === null ? "Chưa có" : `${formatQty(item.onHand)} ${item.baseUnit}`}</p>
        <p className="hint mt-1">Đếm hàng thực tế rồi nhập con số. Nếu chênh lệch, StockAI ghi một dòng kiểm kê vào sổ kho.</p>
      </div>
      <div>
        <label htmlFor="ct-qty" className="label">Số đếm được ({item.baseUnit})</label>
        <input id="ct-qty" inputMode="numeric" autoComplete="off" className="input num" value={counted} onChange={(e) => setCounted(e.target.value.replace(/[^\d]/g, ""))} placeholder="0" autoFocus />
        {diff !== null && (
          <p className="hint mt-1.5">
            {diff === 0 ? "Khớp với hệ thống." : <>Chênh lệch: <span className={`num font-[600] ${diff < 0 ? "text-danger" : "text-success"}`}>{diff > 0 ? "+" : ""}{formatQty(diff)}</span> {item.baseUnit}</>}
          </p>
        )}
      </div>
      {error && <p className="alert-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        <ClipboardCheck size={16} /> {pending ? "Đang lưu…" : "Lưu kiểm kê"}
      </button>
    </form>
  );
}
