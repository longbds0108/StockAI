"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileUp, RotateCcw, Upload } from "lucide-react";
import { toCsv } from "@stockai/domain";
import { PRODUCT_CSV_COLUMNS, SALES_CSV_COLUMNS } from "@stockai/shared";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { errorText, formatQty } from "@/lib/i18n/vi";
import type { ImportPreview } from "@/lib/server/services/imports";

type Kind = "PRODUCTS" | "SALES";
const KIND_INFO: Record<Kind, { label: string; columns: readonly string[]; required: string[]; notes: string[] }> = {
  PRODUCTS: {
    label: "Danh mục sản phẩm",
    columns: PRODUCT_CSV_COLUMNS,
    required: ["sku", "name", "base_unit"],
    notes: [
      "SKU đã có trong cửa hàng sẽ được bỏ qua, không ghi đè.",
      "opening_qty là số tồn đầu: ghi vào sổ kho, sản phẩm vẫn ở trạng thái “Cần đếm” cho tới khi kiểm kê.",
      "Số có thể viết 10.000 hoặc 10000; ước lượng bán dùng dấu phẩy hoặc chấm thập phân.",
    ],
  },
  SALES: {
    label: "Số bán theo ngày",
    columns: SALES_CSV_COLUMNS,
    required: ["sku", "date", "qty"],
    notes: [
      "Dùng làm lịch sử bán cho dự báo. Không trừ tồn kho; để trừ tồn, dùng “Ghi nhận → Bán hàng”.",
      "date: YYYY-MM-DD hoặc DD/MM/YYYY. source: CSV (mặc định), POS hoặc MANUAL. stockout_flag: 1/0 hoặc có/không.",
      "Ngày đã có số bán (cùng SKU, cùng nguồn) sẽ được bỏ qua, không ghi đè.",
    ],
  },
};

const FILE_ERROR: Record<string, string> = {
  EMPTY: "File trống.",
  NOT_UTF8: "File không phải UTF-8. Trong Excel chọn Lưu thành → “CSV UTF-8”.",
  UNTERMINATED_QUOTE: "File có dấu ngoặc kép chưa đóng",
  TOO_MANY_ROWS: "File có quá nhiều dòng",
  HEADER_DUPLICATE: "Dòng tiêu đề có cột trùng tên.",
  COLUMN_TWICE: "Hai cột cùng chỉ một trường dữ liệu",
  MISSING_COLUMNS: "Thiếu cột bắt buộc",
  NOTHING_TO_IMPORT: "Không có dòng mới để nhập: mọi dòng đều đã có.",
};

type FileErrorDetails = { fileError?: string; line?: number; missing?: string[]; field?: string; maxRows?: number; maxBytes?: number };

export function ImportWizard({ storeId, maxBytes, maxRows, canProducts, initialKind }: { storeId: string; maxBytes: number; maxRows: number; canProducts: boolean; initialKind?: Kind }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>(initialKind === "SALES" || !canProducts ? "SALES" : "PRODUCTS");
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"preview" | "apply" | null>(null);
  const [show, setShow] = useState<"all" | "ERROR" | "SKIP">("all");
  const info = KIND_INFO[kind];

  // A file chosen before hydration fires no React onChange: pick it up once mounted.
  useEffect(() => {
    const f = input.current?.files?.[0];
    if (f) void onFile(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  function reset() {
    setFile(null);
    setPreview(null);
    setError(null);
    setShow("all");
    idem.reset();
    if (input.current) input.current.value = "";
  }

  function describe(code: string, details: unknown) {
    const d = (details ?? {}) as FileErrorDetails;
    if (code === "IMPORT_INVALID" && d.fileError) {
      const base = FILE_ERROR[d.fileError] ?? errorText(code);
      if (d.fileError === "MISSING_COLUMNS") return `${base}: ${d.missing?.join(", ")}.`;
      if (d.fileError === "TOO_MANY_ROWS") return `${base} (tối đa ${formatQty(d.maxRows ?? maxRows)} dòng). Hãy chia nhỏ file.`;
      if (d.fileError === "UNTERMINATED_QUOTE") return `${base} (dòng ${d.line}).`;
      if (d.fileError === "COLUMN_TWICE") return `${base} (${d.field}).`;
      return base;
    }
    return errorText(code);
  }

  async function runPreview(next: { name: string; content: string }, k: Kind) {
    setPending("preview");
    setError(null);
    setPreview(null);
    const r = await apiWrite<ImportPreview>("POST", `/api/v1/stores/${storeId}/imports/preview`, { kind: k, fileName: next.name, content: next.content }, { key: crypto.randomUUID() });
    setPending(null);
    if (!r.ok) return setError(describe(r.error.code, r.error.details));
    setPreview(r.data);
    setShow(r.data.summary.error ? "ERROR" : "all");
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    if (f.size > maxBytes) {
      setError(`File quá lớn (tối đa ${Math.round(maxBytes / 1024)} KB). Hãy chia nhỏ file.`);
      return;
    }
    const content = await f.text();
    const next = { name: f.name.slice(0, 200), content };
    setFile(next);
    idem.reset();
    await runPreview(next, kind);
  }

  async function apply() {
    if (!file || !preview) return;
    setPending("apply");
    setError(null);
    const body = { kind, fileName: file.name, content: file.content };
    const r = await apiWrite<{ created: number; skipped: number }>("POST", `/api/v1/stores/${storeId}/imports`, body, { key: idem.keyFor(`${kind}|${preview.fileSha256}`) });
    setPending(null);
    if (!r.ok) {
      setError(describe(r.error.code, r.error.details));
      if (r.error.code === "IMPORT_INVALID" || r.error.code === "CONFLICT") await runPreview(file, kind);
      return;
    }
    toast(`Đã nhập ${formatQty(r.data.created)} dòng${r.data.skipped ? `, bỏ qua ${formatQty(r.data.skipped)}` : ""}`);
    reset();
    router.refresh();
  }

  function download(name: string, rows: (string | number | null)[][]) {
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    a.click();
    URL.revokeObjectURL(url);
  }

  const rows = preview ? preview.rows.filter((r) => show === "all" || r.status === show) : [];
  const canApply = preview && !preview.alreadyImported && preview.summary.error === 0 && preview.summary.create > 0;

  return (
    <div className="space-y-5">
      <section className="app-card p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h2 className="card-title">1. Chọn loại dữ liệu</h2>
            <nav className="segmented mt-3" aria-label="Loại dữ liệu">
              {(["PRODUCTS", "SALES"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  disabled={(k === "PRODUCTS" && !canProducts) || pending !== null}
                  onClick={() => {
                    setKind(k);
                    if (file) void runPreview(file, k);
                  }}
                >
                  {KIND_INFO[k].label}
                </button>
              ))}
            </nav>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-muted">
              {info.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
          <div className="shrink-0 rounded-lg bg-canvas p-4 ring-1 ring-line-soft lg:w-[320px]">
            <p className="text-[12.5px] font-[560] text-ink">Cột trong file</p>
            <p className="mt-1 break-words font-mono text-[11.5px] leading-relaxed text-muted">
              {info.columns.map((c, i) => (
                <span key={c}>
                  <span className={info.required.includes(c) ? "font-[600] text-ink" : ""}>{c}</span>
                  {i < info.columns.length - 1 ? ", " : ""}
                </span>
              ))}
            </p>
            <p className="hint mt-1">Đậm = bắt buộc. Tiêu đề tiếng Việt (ví dụ “Tên sản phẩm”, “Tồn đầu”) cũng được nhận.</p>
            <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => download(kind === "PRODUCTS" ? "stockai-mau-san-pham.csv" : "stockai-mau-so-ban.csv", [[...info.columns]])}>
              <Download size={15} /> Tải file mẫu
            </button>
          </div>
        </div>
      </section>

      <section className="app-card p-5">
        <h2 className="card-title">2. Chọn file CSV</h2>
        <p className="hint mt-1">
          UTF-8, dấu phẩy hoặc chấm phẩy, tối đa {Math.round(maxBytes / 1024)} KB và {formatQty(maxRows)} dòng. File chỉ được kiểm tra ở bước này, chưa ghi gì.
        </p>
        <label
          htmlFor="import-file"
          aria-disabled={pending !== null}
          className="mt-3 flex min-h-[96px] cursor-pointer aria-disabled:pointer-events-none aria-disabled:opacity-60 flex-col items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-line px-4 py-5 text-center transition-colors hover:border-primary hover:bg-primary-light/40"
        >
          <FileUp size={22} className="text-primary" aria-hidden />
          <span className="text-[13.5px] font-[580] text-ink">{file ? file.name : "Bấm để chọn file .csv"}</span>
          <span className="text-[12px] text-subtle">{pending === "preview" ? "Đang kiểm tra…" : file ? "Bấm để chọn file khác" : "Dữ liệu chỉ gửi tới cửa hàng của bạn"}</span>
        </label>
        <input ref={input} id="import-file" type="file" accept=".csv,text/csv" className="sr-only" disabled={pending !== null} onChange={(e) => void onFile(e.target.files?.[0])} />
        {error && (
          <p className="alert-error mt-3" role="alert">
            {error}
          </p>
        )}
      </section>

      {preview && (
        <section className="app-card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-line-soft p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="card-title">3. Xem trước và nhập</h2>
              <p className="mt-1 flex flex-wrap gap-1.5 text-[12.5px]">
                <span className="badge badge-neutral">{formatQty(preview.summary.total)} dòng</span>
                <span className="badge badge-success">{formatQty(preview.summary.create)} sẽ thêm</span>
                {preview.summary.skip > 0 && <span className="badge badge-neutral">{formatQty(preview.summary.skip)} bỏ qua</span>}
                {preview.summary.error > 0 && <span className="badge badge-danger">{formatQty(preview.summary.error)} lỗi</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {preview.summary.error > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    download(`loi-${preview.fileName}`, [["line", "sku", "status", "messages"], ...preview.rows.filter((r) => r.status === "ERROR").map((r) => [r.line, r.sku, r.status, r.messages.join("; ")])])
                  }
                >
                  <Download size={15} /> Tải danh sách lỗi
                </button>
              )}
              <button type="button" className="btn btn-quiet btn-sm" onClick={reset}>
                <RotateCcw size={15} /> Chọn lại
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={!canApply || pending !== null} onClick={() => void apply()}>
                <Upload size={15} /> {pending === "apply" ? "Đang nhập…" : `Nhập ${formatQty(preview.summary.create)} dòng`}
              </button>
            </div>
          </div>

          {preview.alreadyImported && (
            <p className="flex items-start gap-2 border-b border-line-soft bg-canvas px-5 py-3 text-[13px] text-muted">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" /> File này đã được nhập trước đó. StockAI không nhập lại để tránh trùng dữ liệu.
            </p>
          )}
          {preview.summary.error > 0 && (
            <p className="flex items-start gap-2 border-b border-line-soft bg-canvas px-5 py-3 text-[13px] text-muted">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger" /> Còn dòng lỗi nên chưa thể nhập. Sửa trong file rồi chọn lại; StockAI chỉ nhập khi cả file hợp lệ.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line-soft px-5 py-3 text-[12px] text-muted">
            <span className="font-[560] text-ink">Cột nhận diện:</span>
            {preview.columns.map((c) => (
              <span key={c.header} className={c.field ? "" : "text-subtle line-through"} title={c.field ? `→ ${c.field}` : "Bỏ qua cột này"}>
                <span className="font-mono">{c.header || "(trống)"}</span>
                {c.field && c.field !== c.header ? <> → <span className="font-mono text-ink">{c.field}</span></> : null}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-2 px-5 pt-3">
            <nav className="segmented" aria-label="Lọc dòng">
              {(
                [
                  ["all", "Tất cả"],
                  ["ERROR", "Lỗi"],
                  ["SKIP", "Bỏ qua"],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
                  {l}
                </button>
              ))}
            </nav>
          </div>
          {rows.length === 0 ? (
            <p className="px-5 py-8 text-center text-[13px] text-muted">
              <CheckCircle2 size={18} className="mx-auto mb-1 text-success" /> Không có dòng nào ở mục này.
            </p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {rows.slice(0, 200).map((r) => (
                <li key={r.line} className="flex items-start gap-3 px-5 py-2.5">
                  <span className="num w-12 shrink-0 pt-0.5 text-right text-[12px] text-subtle">#{r.line}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px]">
                      <span className="font-mono text-[12px] text-muted">{r.sku || "—"}</span> <span className="font-[560] text-ink">{r.label}</span>
                    </p>
                    {r.messages.length > 0 && <p className={`text-[12.5px] ${r.status === "ERROR" ? "text-danger" : "text-muted"}`}>{r.messages.join(" · ")}</p>}
                  </div>
                  <span className={`badge shrink-0 ${r.status === "CREATE" ? "badge-success" : r.status === "SKIP" ? "badge-neutral" : "badge-danger"}`}>
                    {r.status === "CREATE" ? "Thêm" : r.status === "SKIP" ? "Bỏ qua" : "Lỗi"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {rows.length > 200 && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">Hiển thị 200 dòng đầu. Tải danh sách lỗi để xem đủ.</p>}
          <p className="flex items-center gap-1.5 border-t border-line-soft px-5 py-3 text-[12px] text-subtle">
            <FileSpreadsheet size={14} /> {preview.fileName} · dấu phân cách “{preview.delimiter}”
          </p>
        </section>
      )}
    </div>
  );
}
