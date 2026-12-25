"use client";

import { useI18n } from "@/lib/i18n/client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileUp, RotateCcw, Upload } from "lucide-react";
import { toCsv } from "@stockai/domain";
import { PRODUCT_CSV_COLUMNS, PRODUCT_CSV_COLUMNS_VND, SALES_CSV_COLUMNS } from "@stockai/shared";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import type { ImportPreview } from "@/lib/server/services/imports";

type Kind = "PRODUCTS" | "SALES";
const KIND_INFO: Record<Kind, { label: string; columns: readonly string[]; required: string[]; notes: string[] }> = {
  PRODUCTS: {
    label: "inventory.productList",
    columns: PRODUCT_CSV_COLUMNS,
    required: ["sku", "name", "base_unit"],
    notes: [
      "inventory.skusAlreadyInTheStoreAre",
      "inventory.openingQtyIsTheOpeningStock",
      "inventory.numbersMayBeWritten10000",
    ],
  },
  SALES: {
    label: "inventory.dailySales",
    columns: SALES_CSV_COLUMNS,
    required: ["sku", "date", "qty"],
    notes: [
      "inventory.usedAsSalesHistoryForForecasting",
      "inventory.dateYyyyMmDdOrDd",
      "inventory.salesPriceColumns",
      "inventory.daysThatAlreadyHaveSalesSame",
    ],
  },
};

const FILE_ERROR: Record<string, string> = {
  EMPTY: "common.theFileIsEmpty",
  NOT_UTF8: "inventory.theFileIsNotUtf8",
  UNTERMINATED_QUOTE: "inventory.theFileHasAnUnclosedQuotation",
  TOO_MANY_ROWS: "inventory.theFileHasTooManyLines",
  HEADER_DUPLICATE: "inventory.theHeaderRowHasDuplicateColumns",
  COLUMN_TWICE: "inventory.twoColumnsPointToTheSame",
  MISSING_COLUMNS: "inventory.requiredColumnsAreMissing",
  NOTHING_TO_IMPORT: "inventory.thereAreNoNewLinesTo",
};

type FileErrorDetails = { fileError?: string; line?: number; missing?: string[]; field?: string; maxRows?: number; maxBytes?: number };

export function ImportWizard({ storeId, maxBytes, maxRows, canProducts, initialKind }: { storeId: string; maxBytes: number; maxRows: number; canProducts: boolean; initialKind?: Kind }) {
  const { t, fmt, currency } = useI18n();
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
  // stores in VND keep the template they already use; every file format stays accepted
  const info = kind === "PRODUCTS" && currency === "VND" ? { ...KIND_INFO.PRODUCTS, columns: PRODUCT_CSV_COLUMNS_VND } : KIND_INFO[kind];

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
      const base = FILE_ERROR[d.fileError] ? t(FILE_ERROR[d.fileError]!) : fmt.error(code);
      if (d.fileError === "MISSING_COLUMNS") return `${base}: ${d.missing?.join(", ")}.`;
      if (d.fileError === "TOO_MANY_ROWS") return t("inventory.atMostLinesSplitTheFile", { base, value: fmt.qty(d.maxRows ?? maxRows) });
      if (d.fileError === "UNTERMINATED_QUOTE") return t("inventory.line", { base, line: d.line });
      if (d.fileError === "COLUMN_TWICE") return `${base} (${d.field}).`;
      return base;
    }
    return fmt.error(code);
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
      setError(t("inventory.theFileIsTooLargeAt", { value: Math.round(maxBytes / 1024) }));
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
    toast(t("inventory.importedLines", { created: fmt.qty(r.data.created), value: r.data.skipped ? t("inventory.skipped2", { skipped: fmt.qty(r.data.skipped) }) : "" }));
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
            <h2 className="card-title">{t("inventory.1ChooseTheDataType")}</h2>
            <nav className="segmented mt-3" aria-label={t("inventory.dataType")}>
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
                  {t(KIND_INFO[k].label)}
                </button>
              ))}
            </nav>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-muted">
              {info.notes.map((n) => (
                <li key={n}>{t(n)}</li>
              ))}
            </ul>
          </div>
          <div className="shrink-0 rounded-lg bg-canvas p-4 ring-1 ring-line-soft lg:w-[320px]">
            <p className="text-[12.5px] font-[560] text-ink">{t("inventory.columnsInTheFile")}</p>
            <p className="mt-1 break-words font-mono text-[11.5px] leading-relaxed text-muted">
              {info.columns.map((c, i) => (
                <span key={c}>
                  <span className={info.required.includes(c) ? "font-[600] text-ink" : ""}>{c}</span>
                  {i < info.columns.length - 1 ? ", " : ""}
                </span>
              ))}
            </p>
            <p className="hint mt-1">{t("inventory.boldRequiredVietnameseHeadersForExample")}</p>
            <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => download(t(kind === "PRODUCTS" ? "inventory.templateProducts" : "inventory.templateSales"), [[...info.columns]])}>
              <Download size={15} />{" "}{t("inventory.downloadTemplate")}
            </button>
          </div>
        </div>
      </section>

      <section className="app-card p-5">
        <h2 className="card-title">{t("inventory.2ChooseACsvFile")}</h2>
        <p className="hint mt-1">
          {t("inventory.utf8CommaOrSemicolonUp", { value: Math.round(maxBytes / 1024), maxRows: fmt.qty(maxRows) })}
        </p>
        <label
          htmlFor="import-file"
          aria-disabled={pending !== null}
          className="mt-3 flex min-h-[96px] cursor-pointer aria-disabled:pointer-events-none aria-disabled:opacity-60 flex-col items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-line px-4 py-5 text-center transition-colors hover:border-primary hover:bg-primary-light/40"
        >
          <FileUp size={22} className="text-primary" aria-hidden />
          <span className="text-[13.5px] font-[580] text-ink">{file ? file.name : t("inventory.clickToChooseACsvFile")}</span>
          <span className="text-[12px] text-subtle">{pending === "preview" ? t("inventory.checking") : file ? t("inventory.clickToChooseAnotherFile") : t("inventory.theDataGoesOnlyToYour")}</span>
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
              <h2 className="card-title">{t("inventory.3PreviewAndImport")}</h2>
              <p className="mt-1 flex flex-wrap gap-1.5 text-[12.5px]">
                <span className="badge badge-neutral">{t("inventory.lines", { total: fmt.qty(preview.summary.total) })}</span>
                <span className="badge badge-success">{t("inventory.toAdd", { create: fmt.qty(preview.summary.create) })}</span>
                {preview.summary.skip > 0 && <span className="badge badge-neutral">{t("inventory.skipped3", { skip: fmt.qty(preview.summary.skip) })}</span>}
                {preview.summary.error > 0 && <span className="badge badge-danger">{t("inventory.errors", { error: fmt.qty(preview.summary.error) })}</span>}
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
                  <Download size={15} />{" "}{t("inventory.downloadErrorList")}
                </button>
              )}
              <button type="button" className="btn btn-quiet btn-sm" onClick={reset}>
                <RotateCcw size={15} />{" "}{t("inventory.startOver")}
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={!canApply || pending !== null} onClick={() => void apply()}>
                <Upload size={15} /> {pending === "apply" ? t("common.adding") : t("inventory.importLines", { create: fmt.qty(preview.summary.create) })}
              </button>
            </div>
          </div>

          {preview.alreadyImported && (
            <p className="flex items-start gap-2 border-b border-line-soft bg-canvas px-5 py-3 text-[13px] text-muted">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" />{" "}{t("common.thisFileWasImportedBeforeStockai")}
            </p>
          )}
          {preview.summary.error > 0 && (
            <p className="flex items-start gap-2 border-b border-line-soft bg-canvas px-5 py-3 text-[13px] text-muted">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger" />{" "}{t("inventory.thereAreLinesWithErrorsSo")}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line-soft px-5 py-3 text-[12px] text-muted">
            <span className="font-[560] text-ink">{t("inventory.columnsRecognized")}</span>
            {preview.columns.map((c) => (
              <span key={c.header} className={c.field ? "" : "text-subtle line-through"} title={c.field ? `→ ${c.field}` : t("inventory.thisColumnIsIgnored")}>
                <span className="font-mono">{c.header || t("inventory.blank")}</span>
                {c.field && c.field !== c.header ? <> → <span className="font-mono text-ink">{c.field}</span></> : null}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-2 px-5 pt-3">
            <nav className="segmented" aria-label={t("inventory.filterLines")}>
              {(
                [
                  ["all", t("common.all")],
                  ["ERROR", t("inventory.errors2")],
                  ["SKIP", t("inventory.skipped4")],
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
              <CheckCircle2 size={18} className="mx-auto mb-1 text-success" />{" "}{t("inventory.noLinesHere")}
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
                    {r.status === "CREATE" ? t("common.add") : r.status === "SKIP" ? t("inventory.skipped4") : t("inventory.errors2")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {rows.length > 200 && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">{t("inventory.showingTheFirst200LinesDownload")}</p>}
          <p className="flex items-center gap-1.5 border-t border-line-soft px-5 py-3 text-[12px] text-subtle">
            <FileSpreadsheet size={14} />{" "}{t("inventory.separator", { fileName: preview.fileName, delimiter: preview.delimiter })}
          </p>
        </section>
      )}
    </div>
  );
}
