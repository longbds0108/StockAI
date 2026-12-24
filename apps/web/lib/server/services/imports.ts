import { createHash } from "node:crypto";
import { normalizeHeader, parseBoolLoose, parseCsv, parseDateLoose, parseDecimalLoose, parseIntLoose } from "@stockai/domain";
import { isUniqueViolation, Prisma } from "@stockai/db";
import { AppError, createProductSchema, type ImportFileInput, type ImportKindValue } from "@stockai/shared";
import { getDb } from "../db";
import { getEnv } from "../env";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { applyMovement } from "./inventory";

/**
 * CSV import (spec §4). Two steps over the same server-side parse:
 *  - preview: parse + validate, no writes;
 *  - apply: parse again (never trusts the client's preview), refuse if any row has an error,
 *    then write everything in one transaction with an import batch id.
 * Existing data is never overwritten: a product SKU or a sales day that already exists is skipped
 * and listed as skipped in the preview.
 */

export type ImportRowStatus = "CREATE" | "SKIP" | "ERROR";
export type ImportPreviewRow = {
  line: number;
  status: ImportRowStatus;
  sku: string;
  /** product name (products) or "date · qty" (sales), for display */
  label: string;
  messages: string[];
};
export type ImportPreview = {
  kind: ImportKindValue;
  fileName: string;
  fileSha256: string;
  delimiter: "," | ";";
  columns: { header: string; field: string | null }[];
  rows: ImportPreviewRow[];
  summary: { total: number; create: number; skip: number; error: number };
  /** this exact file was already applied */
  alreadyImported: boolean;
};
export type ImportResult = { batchId: string; kind: ImportKindValue; created: number; skipped: number; total: number };

const MAX_QTY = 1_000_000;

const PRODUCT_ALIASES: Record<string, string> = {
  sku: "sku", ma_sku: "sku", ma_hang: "sku",
  name: "name", ten: "name", ten_san_pham: "name", ten_hang: "name",
  barcode: "barcode", ma_vach: "barcode",
  base_unit: "base_unit", unit: "base_unit", don_vi: "base_unit", don_vi_ban: "base_unit", dvt: "base_unit",
  pack_size: "pack_size", quy_cach: "pack_size", so_don_vi_moi_thung: "pack_size",
  opening_qty: "opening_qty", ton_dau: "opening_qty", ton_kho: "opening_qty", so_ton: "opening_qty",
  estimated_daily_sales: "estimated_daily_sales", ban_moi_ngay: "estimated_daily_sales", uoc_luong_ban_moi_ngay: "estimated_daily_sales",
  lead_days: "lead_days", so_ngay_giao: "lead_days", ngay_giao_hang: "lead_days",
  safety_stock: "safety_stock", ton_an_toan: "safety_stock",
  price_vnd: "price_vnd", price: "price_vnd", gia_ban: "price_vnd", gia: "price_vnd",
};
const SALES_ALIASES: Record<string, string> = {
  sku: "sku", ma_sku: "sku", ma_hang: "sku",
  date: "date", ngay: "date", ngay_ban: "date",
  qty: "qty", so_luong: "qty", sl: "qty", so_ban: "qty",
  source: "source", nguon: "source",
  stockout_flag: "stockout_flag", stockout: "stockout_flag", het_hang: "stockout_flag",
};
const REQUIRED: Record<ImportKindValue, string[]> = { PRODUCTS: ["sku", "name", "base_unit"], SALES: ["sku", "date", "qty"] };

type Parsed = {
  preview: ImportPreview;
  products: { line: number; input: ReturnType<typeof createProductSchema.parse>; openingQty: number | null }[];
  sales: { line: number; productId: string; date: string; qty: number; source: "CSV" | "POS" | "MANUAL"; stockout: boolean }[];
};

function requireImportPermission(access: StoreAccess, kind: ImportKindValue) {
  if (!hasPermission(access, "import.run")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (kind === "PRODUCTS" && !(hasPermission(access, "product.create") && hasPermission(access, "inventory.move"))) {
    throw new AppError("FORBIDDEN", "You do not have permission for this action");
  }
}

async function parseAndValidate(access: StoreAccess, input: ImportFileInput): Promise<Parsed> {
  const env = getEnv();
  if (Buffer.byteLength(input.content, "utf8") > env.IMPORT_MAX_BYTES) {
    throw new AppError("FILE_TOO_LARGE", "File is too large", { maxBytes: env.IMPORT_MAX_BYTES });
  }
  const csv = parseCsv(input.content, { maxRows: env.IMPORT_MAX_ROWS });
  if (!csv.ok) {
    throw new AppError("IMPORT_INVALID", "The file could not be read", { fileError: csv.error, line: csv.line, maxRows: env.IMPORT_MAX_ROWS });
  }
  const aliases = input.kind === "PRODUCTS" ? PRODUCT_ALIASES : SALES_ALIASES;
  const columns = csv.header.map((h) => ({ header: h, field: aliases[h] ?? null }));
  const mapped = new Set<string>();
  for (const c of columns) {
    if (!c.field) continue;
    if (mapped.has(c.field)) throw new AppError("IMPORT_INVALID", "Two columns map to the same field", { fileError: "COLUMN_TWICE", field: c.field });
    mapped.add(c.field);
  }
  const missing = REQUIRED[input.kind].filter((f) => !mapped.has(f));
  if (missing.length) throw new AppError("IMPORT_INVALID", "Required columns are missing", { fileError: "MISSING_COLUMNS", missing });

  const index = new Map(columns.flatMap((c, i) => (c.field ? [[c.field, i] as const] : [])));
  const cell = (cells: string[], f: string) => {
    const i = index.get(f);
    return i === undefined ? "" : (cells[i] ?? "").trim();
  };
  // stable fingerprint of the content, so the same file cannot be applied twice
  const fileSha256 = createHash("sha256").update(input.content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n")).digest("hex");
  const db = getDb();
  const alreadyImported = Boolean(
    await db.importBatch.findUnique({ where: { storeId_kind_fileSha256: { storeId: access.storeId, kind: input.kind, fileSha256 } }, select: { id: true } }),
  );
  const rows: ImportPreviewRow[] = [];
  const out: Parsed = { preview: undefined as never, products: [], sales: [] };

  if (input.kind === "PRODUCTS") {
    const skus = csv.rows.map((r) => cell(r.cells, "sku")).filter(Boolean);
    const barcodes = csv.rows.map((r) => cell(r.cells, "barcode")).filter(Boolean);
    const existing = await db.product.findMany({
      where: { storeId: access.storeId, OR: [{ sku: { in: skus } }, { barcode: { in: barcodes } }] },
      select: { sku: true, barcode: true },
    });
    const existingSku = new Set(existing.map((p) => p.sku));
    const existingBarcode = new Set(existing.flatMap((p) => (p.barcode ? [p.barcode] : [])));
    const seenSku = new Map<string, number>();
    const seenBarcode = new Map<string, number>();

    for (const r of csv.rows) {
      const c = (f: string) => cell(r.cells, f);
      const messages: string[] = [];
      const sku = c("sku");
      const name = c("name");
      const int = (f: string, label: string, min: number, max: number) => {
        const raw = c(f);
        if (!raw) return undefined;
        const n = parseIntLoose(raw);
        if (n === null || n < min || n > max) {
          messages.push(`${label} phải là số nguyên từ ${min} đến ${max.toLocaleString("vi-VN")}`);
          return undefined;
        }
        return n;
      };
      const packSize = int("pack_size", "Quy cách (pack_size)", 1, 10_000);
      const leadDays = int("lead_days", "Số ngày giao (lead_days)", 0, 365);
      const safetyStock = int("safety_stock", "Tồn an toàn (safety_stock)", 0, MAX_QTY);
      const openingQty = int("opening_qty", "Tồn đầu (opening_qty)", 0, MAX_QTY);
      let priceVnd: string | null = null;
      if (c("price_vnd")) {
        const n = parseIntLoose(c("price_vnd"));
        if (n === null) messages.push("Giá bán (price_vnd) phải là số đồng, không có phần lẻ");
        else priceVnd = String(n);
      }
      let estimated: string | null = null;
      if (c("estimated_daily_sales")) {
        estimated = parseDecimalLoose(c("estimated_daily_sales"));
        if (estimated === null) messages.push("Ước lượng bán mỗi ngày phải là số, tối đa 3 chữ số thập phân");
      }
      const candidate = {
        sku,
        name,
        baseUnit: c("base_unit"),
        barcode: c("barcode") || null,
        estimatedDailySales: estimated,
        priceVnd,
        ...(packSize !== undefined ? { packSize } : {}),
        ...(leadDays !== undefined ? { leadDays } : {}),
        ...(safetyStock !== undefined ? { safetyStock } : {}),
      };
      const parsed = createProductSchema.safeParse(candidate);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const f = String(issue.path[0] ?? "");
          const msg = FIELD_MESSAGE[f];
          if (msg && !messages.includes(msg)) messages.push(msg);
        }
      }
      if (sku) {
        const prev = seenSku.get(sku);
        if (prev) messages.push(`SKU trùng với dòng ${prev} trong file`);
        else seenSku.set(sku, r.line);
      }
      const barcode = c("barcode");
      if (barcode) {
        const prev = seenBarcode.get(barcode);
        if (prev) messages.push(`Mã vạch trùng với dòng ${prev} trong file`);
        else seenBarcode.set(barcode, r.line);
      }

      let status: ImportRowStatus = messages.length ? "ERROR" : "CREATE";
      if (status === "CREATE" && existingSku.has(sku)) {
        status = "SKIP";
        messages.push("SKU đã có trong danh mục: giữ nguyên, không ghi đè");
      } else if (status === "CREATE" && barcode && existingBarcode.has(barcode)) {
        status = "ERROR";
        messages.push("Mã vạch đã thuộc sản phẩm khác trong cửa hàng");
      }
      rows.push({ line: r.line, status, sku, label: name, messages });
      if (status === "CREATE" && parsed.success) out.products.push({ line: r.line, input: parsed.data, openingQty: openingQty ?? null });
    }
  } else {
    const store = await db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true } });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: store.timezone }).format(new Date()); // YYYY-MM-DD
    const oldest = `${Number(today.slice(0, 4)) - 3}${today.slice(4)}`;
    const skus = [...new Set(csv.rows.map((r) => cell(r.cells, "sku")).filter(Boolean))];
    const products = await db.product.findMany({ where: { storeId: access.storeId, sku: { in: skus } }, select: { id: true, sku: true } });
    const bySku = new Map(products.map((p) => [p.sku, p.id]));
    const seen = new Map<string, number>();
    const candidates: { row: ImportPreviewRow; sale: Parsed["sales"][number] }[] = [];

    for (const r of csv.rows) {
      const c = (f: string) => cell(r.cells, f);
      const messages: string[] = [];
      const sku = c("sku");
      const productId = sku ? bySku.get(sku) : undefined;
      if (!sku) messages.push("Thiếu SKU");
      else if (!productId) messages.push("Không có SKU này trong danh mục. Hãy thêm sản phẩm trước");
      const date = parseDateLoose(c("date"));
      if (!date) messages.push("Ngày phải theo dạng YYYY-MM-DD hoặc DD/MM/YYYY");
      else if (date > today) messages.push("Ngày bán nằm trong tương lai");
      else if (date < oldest) messages.push("Ngày bán cũ hơn 3 năm");
      const qty = parseIntLoose(c("qty"));
      if (qty === null || qty > MAX_QTY) messages.push(`Số lượng phải là số nguyên từ 0 đến ${MAX_QTY.toLocaleString("vi-VN")}`);
      const rawSource = normalizeHeader(c("source")).toUpperCase() || "CSV";
      const source = (["CSV", "POS", "MANUAL"] as const).find((s) => s === rawSource);
      if (!source) messages.push("Nguồn (source) chỉ nhận CSV, POS hoặc MANUAL");
      const stockout = parseBoolLoose(c("stockout_flag"));
      if (stockout === null) messages.push("Hết hàng (stockout_flag) nhận 1/0, có/không, true/false");
      if (productId && date && source) {
        const key = `${productId}|${date}|${source}`;
        const prev = seen.get(key);
        if (prev) messages.push(`Trùng SKU, ngày và nguồn với dòng ${prev} trong file`);
        else seen.set(key, r.line);
      }
      const row: ImportPreviewRow = {
        line: r.line,
        status: messages.length ? "ERROR" : "CREATE",
        sku,
        label: `${date ?? c("date")} · ${c("qty")}`,
        messages,
      };
      rows.push(row);
      if (row.status === "CREATE") candidates.push({ row, sale: { line: r.line, productId: productId!, date: date!, qty: qty!, source: source!, stockout: stockout! } });
    }
    if (candidates.length) {
      const existing = await db.dailySale.findMany({
        where: {
          storeId: access.storeId,
          productId: { in: [...new Set(candidates.map((x) => x.sale.productId))] },
          date: { in: [...new Set(candidates.map((x) => new Date(`${x.sale.date}T00:00:00Z`)))] },
        },
        select: { productId: true, date: true, source: true },
      });
      const have = new Set(existing.map((e) => `${e.productId}|${e.date.toISOString().slice(0, 10)}|${e.source}`));
      for (const { row, sale } of candidates) {
        if (have.has(`${sale.productId}|${sale.date}|${sale.source}`)) {
          row.status = "SKIP";
          row.messages.push("Đã có số bán của ngày này: giữ nguyên, không ghi đè");
        } else out.sales.push(sale);
      }
    }
  }

  const summary = {
    total: rows.length,
    create: rows.filter((r) => r.status === "CREATE").length,
    skip: rows.filter((r) => r.status === "SKIP").length,
    error: rows.filter((r) => r.status === "ERROR").length,
  };
  out.preview = { kind: input.kind, fileName: input.fileName, fileSha256, delimiter: csv.delimiter, columns, rows, summary, alreadyImported };
  return out;
}

const FIELD_MESSAGE: Record<string, string> = {
  sku: "SKU chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới (tối đa 64 ký tự)",
  name: "Tên sản phẩm bắt buộc, tối đa 120 ký tự",
  baseUnit: "Đơn vị bán bắt buộc, tối đa 20 ký tự",
  barcode: "Mã vạch gồm 4–64 chữ hoặc số",
  packSize: "Quy cách (pack_size) phải là số nguyên từ 1 đến 10.000",
  estimatedDailySales: "Ước lượng bán mỗi ngày phải là số, tối đa 3 chữ số thập phân",
  safetyStock: "Tồn an toàn (safety_stock) không hợp lệ",
  leadDays: "Số ngày giao (lead_days) phải từ 0 đến 365",
  priceVnd: "Giá bán (price_vnd) không hợp lệ",
};

export async function previewImport(access: StoreAccess, input: ImportFileInput): Promise<ImportPreview> {
  requireImportPermission(access, input.kind);
  return (await parseAndValidate(access, input)).preview;
}

export async function applyImport(access: StoreAccess, input: ImportFileInput, requestId?: string): Promise<ImportResult> {
  requireImportPermission(access, input.kind);
  const { preview, products, sales } = await parseAndValidate(access, input);
  if (preview.alreadyImported) throw new AppError("IMPORT_DUPLICATE", "This file was already imported");
  if (preview.summary.error > 0) {
    throw new AppError("IMPORT_INVALID", "Some rows have errors", {
      rowErrors: preview.rows.filter((r) => r.status === "ERROR").slice(0, 50).map((r) => ({ line: r.line, messages: r.messages })),
      errorCount: preview.summary.error,
    });
  }
  if (preview.summary.create === 0) throw new AppError("IMPORT_INVALID", "Nothing new to import", { fileError: "NOTHING_TO_IMPORT" });

  try {
    return await getDb().$transaction(
      async (tx) => {
        const batch = await tx.importBatch.create({
          data: {
            storeId: access.storeId,
            kind: input.kind,
            fileName: input.fileName,
            fileSha256: preview.fileSha256,
            rowCount: preview.summary.total,
            createdCount: preview.summary.create,
            skippedCount: preview.summary.skip,
            actorId: access.userId,
          },
        });
        if (input.kind === "PRODUCTS") {
          for (const p of products) {
            const { priceVnd, estimatedDailySales, ...rest } = p.input;
            const row = await tx.product.create({
              data: {
                ...rest,
                storeId: access.storeId,
                priceVnd: priceVnd == null ? null : BigInt(priceVnd),
                estimatedDailySales: estimatedDailySales == null ? null : new Prisma.Decimal(estimatedDailySales),
              },
            });
            await recordAudit(tx, {
              storeId: access.storeId,
              actorId: access.userId,
              action: "product.create",
              resource: "product",
              resourceId: row.id,
              after: { sku: row.sku, name: row.name, batchId: batch.id, line: p.line },
              requestId,
            });
            if (p.openingQty && p.openingQty > 0) {
              // opening stock typed into a file is not a physical count: the product stays "cần kiểm kê"
              await applyMovement(tx, {
                storeId: access.storeId,
                productId: row.id,
                type: "OPENING",
                delta: p.openingQty,
                sourceType: "IMPORT",
                sourceId: batch.id,
                sourceLine: p.line,
                actorId: access.userId,
                reason: `CSV ${input.fileName}`,
                expectedVersion: 0,
              });
            } else if (p.openingQty === 0) {
              await tx.inventoryBalance.create({ data: { storeId: access.storeId, productId: row.id, onHand: 0 } });
            }
          }
        } else {
          await tx.dailySale.createMany({
            data: sales.map((s) => ({
              storeId: access.storeId,
              productId: s.productId,
              date: new Date(`${s.date}T00:00:00Z`),
              qty: s.qty,
              source: s.source,
              stockoutFlag: s.stockout,
              provenance: `csv:${input.fileName}:line ${s.line}`,
              batchId: batch.id,
              actorId: access.userId,
            })),
          });
        }
        const result: ImportResult = {
          batchId: batch.id,
          kind: input.kind,
          created: preview.summary.create,
          skipped: preview.summary.skip,
          total: preview.summary.total,
        };
        await recordAudit(tx, {
          storeId: access.storeId,
          actorId: access.userId,
          action: "import.apply",
          resource: "import_batch",
          resourceId: batch.id,
          after: { ...result, fileSha256: preview.fileSha256 },
          requestId,
        });
        return result;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  } catch (err) {
    // a concurrent import of the same file, or a row that appeared between parse and write
    if (isUniqueViolation(err) && JSON.stringify((err as { meta?: unknown }).meta ?? {}).includes("file_sha256")) {
      throw new AppError("IMPORT_DUPLICATE", "This file was already imported");
    }
    if (isUniqueViolation(err)) throw new AppError("CONFLICT", "Data changed while importing; preview the file again");
    throw err;
  }
}

export type ImportBatchDto = { id: string; kind: ImportKindValue; fileName: string; rowCount: number; createdCount: number; skippedCount: number; createdAt: string };

export async function listImportBatches(access: StoreAccess, limit = 20): Promise<ImportBatchDto[]> {
  const rows = await getDb().importBatch.findMany({ where: { storeId: access.storeId }, orderBy: { createdAt: "desc" }, take: limit });
  return rows.map((b) => ({
    id: b.id,
    kind: b.kind,
    fileName: b.fileName,
    rowCount: b.rowCount,
    createdCount: b.createdCount,
    skippedCount: b.skippedCount,
    createdAt: b.createdAt.toISOString(),
  }));
}
