import { createHash, randomUUID } from "node:crypto";
import { normalizeHeader, parseBoolLoose, parseCsv, parseDateLoose, parseDecimalLoose, parseIntLoose, saleAmount } from "@stockai/domain";
import { isUniqueViolation, Prisma } from "@stockai/db";
import { AppError, createProductSchema, currencyInfo, isCurrencyCode, LEGACY_CURRENCY, toMinor, type ImportFileInput, type ImportKindValue } from "@stockai/shared";
import { getDb } from "../db";
import { getEnv } from "../env";
import { hasPermission, type StoreAccess } from "../permissions/access";
import type { MessageKey } from "../../i18n/core";
import { readerI18n } from "../text";
import { recordAudit } from "./audit";
import { recordCosts, type CostedMovement } from "./costs";
import { lockStoreRow } from "./procurement-common";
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
  price_vnd: "price_vnd", price: "price", gia_ban: "price", gia: "price",
  price_currency: "price_currency", currency: "price_currency", loai_tien: "price_currency", tien_te: "price_currency",
};
const SALES_ALIASES: Record<string, string> = {
  sku: "sku", ma_sku: "sku", ma_hang: "sku",
  date: "date", ngay: "date", ngay_ban: "date",
  qty: "qty", so_luong: "qty", sl: "qty", so_ban: "qty",
  source: "source", nguon: "source",
  stockout_flag: "stockout_flag", stockout: "stockout_flag", het_hang: "stockout_flag",
  unit_price: "unit_price", price: "unit_price", gia_ban: "unit_price", don_gia: "unit_price", gia: "unit_price",
  discount: "discount", giam_gia: "discount", chiet_khau: "discount",
  currency: "currency", loai_tien: "currency", tien_te: "currency",
};
const REQUIRED: Record<ImportKindValue, string[]> = { PRODUCTS: ["sku", "name", "base_unit"], SALES: ["sku", "date", "qty"] };

type Parsed = {
  preview: ImportPreview;
  products: { line: number; input: ReturnType<typeof createProductSchema.parse>; openingQty: number | null }[];
  sales: { line: number; productId: string; date: string; qty: number; source: "CSV" | "POS" | "MANUAL"; stockout: boolean; amount: { currency: string; unitPrice: bigint; gross: bigint; discount: bigint; net: bigint } | null }[];
};

function requireImportPermission(access: StoreAccess, kind: ImportKindValue) {
  if (!hasPermission(access, "import.run")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (kind === "PRODUCTS" && !(hasPermission(access, "product.create") && hasPermission(access, "inventory.move"))) {
    throw new AppError("FORBIDDEN", "You do not have permission for this action");
  }
}

type Price = { minor: string | null; currency: string } | { problem: MessageKey; currency: string };

/**
 * The price of a product row. `price_vnd` is whole dong, as always. `price` is in `price_currency`, or in the store's
 * currency. "1.250" can be one or one thousand: when the usual CSV reading (decimal point) and the reader's own number
 * format disagree, the row is refused instead of guessed.
 */
function readPrice(price: string, priceVnd: string, currencyCell: string, storeCurrency: string, parseLocal: (text: string, currency: string) => string | null): Price {
  if (priceVnd && price) return { problem: "import.priceTwice", currency: storeCurrency };
  if (priceVnd) {
    const n = parseIntLoose(priceVnd);
    return n === null ? { problem: "import.priceVnd", currency: LEGACY_CURRENCY } : { minor: String(n), currency: LEGACY_CURRENCY };
  }
  const currency = currencyCell || storeCurrency;
  if (!price) return { minor: null, currency };
  if (!isCurrencyCode(currency)) return { problem: "import.priceCurrency", currency };
  if (currencyInfo(currency).minorDigits === 0) {
    // no decimals in this currency: a point or a comma can only group thousands
    const n = /[.,]\d{1,2}$/.test(price) ? null : parseIntLoose(price);
    return n === null ? { problem: "import.price", currency } : { minor: String(n), currency };
  }
  let plain: string | null = null;
  try {
    plain = toMinor(price, currency).toString();
  } catch {
    // not in the plain form 1234.50
  }
  const local = parseLocal(price, currency);
  if (plain !== null && local !== null && plain !== local) return { problem: "import.priceAmbiguous", currency };
  const minor = plain ?? local;
  return minor === null ? { problem: "import.price", currency } : { minor, currency };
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
  const store = await db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true, country: true, currency: true } });
  const { t, fmt } = await readerI18n(access.storeId);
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
      const int = (f: string, min: number, max: number) => {
        const raw = c(f);
        if (!raw) return undefined;
        const n = parseIntLoose(raw);
        if (n === null || n < min || n > max) {
          messages.push(t("import.wholeNumber", { label: t(`import.field.${f}`), min, max: fmt.qty(max) }));
          return undefined;
        }
        return n;
      };
      const packSize = int("pack_size", 1, 10_000);
      const leadDays = int("lead_days", 0, 365);
      const safetyStock = int("safety_stock", 0, MAX_QTY);
      const openingQty = int("opening_qty", 0, MAX_QTY);
      const price = readPrice(c("price"), c("price_vnd"), c("price_currency").toUpperCase(), store.currency, fmt.parseMoney);
      if ("problem" in price) messages.push(t(price.problem, { currency: price.currency }));
      let estimated: string | null = null;
      if (c("estimated_daily_sales")) {
        estimated = parseDecimalLoose(c("estimated_daily_sales"));
        if (estimated === null) messages.push(t("import.estimatedDailySales"));
      }
      const candidate = {
        sku,
        name,
        baseUnit: c("base_unit"),
        barcode: c("barcode") || null,
        estimatedDailySales: estimated,
        priceMinor: "minor" in price ? price.minor : null,
        ...("minor" in price && price.minor !== null ? { priceCurrency: price.currency } : {}),
        ...(packSize !== undefined ? { packSize } : {}),
        ...(leadDays !== undefined ? { leadDays } : {}),
        ...(safetyStock !== undefined ? { safetyStock } : {}),
      };
      const parsed = createProductSchema.safeParse(candidate);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const f = String(issue.path[0] ?? "");
          const msg = FIELD_MESSAGE[f] && t(FIELD_MESSAGE[f], { max: fmt.qty(10_000) });
          if (msg && !messages.includes(msg)) messages.push(msg);
        }
      }
      if (sku) {
        const prev = seenSku.get(sku);
        if (prev) messages.push(t("import.skuTwice", { line: prev }));
        else seenSku.set(sku, r.line);
      }
      const barcode = c("barcode");
      if (barcode) {
        const prev = seenBarcode.get(barcode);
        if (prev) messages.push(t("import.barcodeTwice", { line: prev }));
        else seenBarcode.set(barcode, r.line);
      }

      let status: ImportRowStatus = messages.length ? "ERROR" : "CREATE";
      if (status === "CREATE" && existingSku.has(sku)) {
        status = "SKIP";
        messages.push(t("import.skuExists"));
      } else if (status === "CREATE" && barcode && existingBarcode.has(barcode)) {
        status = "ERROR";
        messages.push(t("import.barcodeTaken"));
      }
      rows.push({ line: r.line, status, sku, label: name, messages });
      if (status === "CREATE" && parsed.success) out.products.push({ line: r.line, input: parsed.data, openingQty: openingQty ?? null });
    }
  } else {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: store.timezone }).format(new Date()); // YYYY-MM-DD
    // 03/04/2027 is 4 March in a US store and 3 April elsewhere
    const monthFirst = store.country === "US";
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
      if (!sku) messages.push(t("import.skuMissing"));
      else if (!productId) messages.push(t("import.skuUnknown"));
      const date = parseDateLoose(c("date"), monthFirst);
      if (!date) messages.push(t(monthFirst ? "import.dateFormatUs" : "import.dateFormat"));
      else if (date > today) messages.push(t("import.dateFuture"));
      else if (date < oldest) messages.push(t("import.dateOld"));
      const qty = parseIntLoose(c("qty"));
      if (qty === null || qty > MAX_QTY) messages.push(t("import.wholeNumber", { label: t("common.quantity"), min: 0, max: fmt.qty(MAX_QTY) }));
      const rawSource = normalizeHeader(c("source")).toUpperCase() || "CSV";
      const source = (["CSV", "POS", "MANUAL"] as const).find((s) => s === rawSource);
      if (!source) messages.push(t("import.source"));
      const stockout = parseBoolLoose(c("stockout_flag"));
      if (stockout === null) messages.push(t("import.stockout"));
      // the price is optional: without one the sale counts for quantities, and revenue says it is incomplete
      const price = readPrice(c("unit_price"), "", c("currency").toUpperCase(), store.currency, fmt.parseMoney);
      const discount = readPrice(c("discount"), "", c("currency").toUpperCase(), store.currency, fmt.parseMoney);
      for (const p of [price, discount]) if ("problem" in p && !messages.includes(t(p.problem, { currency: p.currency }))) messages.push(t(p.problem, { currency: p.currency }));
      let amount: Parsed["sales"][number]["amount"] = null;
      if (!("problem" in price) && !("problem" in discount) && qty !== null && qty <= MAX_QTY) {
        if (price.minor !== null) {
          try {
            amount = { currency: price.currency, unitPrice: BigInt(price.minor), ...saleAmount(BigInt(price.minor), qty, BigInt(discount.minor ?? 0)) };
          } catch {
            messages.push(t("import.discountTooBig"));
          }
        } else if (discount.minor !== null) messages.push(t("import.discountNeedsPrice"));
      }
      if (productId && date && source) {
        const key = `${productId}|${date}|${source}`;
        const prev = seen.get(key);
        if (prev) messages.push(t("import.saleTwice", { line: prev }));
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
      if (row.status === "CREATE") candidates.push({ row, sale: { line: r.line, productId: productId!, date: date!, qty: qty!, source: source!, stockout: stockout!, amount } });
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
          row.messages.push(t("import.saleExists"));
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

const FIELD_MESSAGE: Record<string, MessageKey> = {
  sku: "import.sku",
  name: "import.name",
  baseUnit: "import.baseUnit",
  barcode: "import.barcode",
  packSize: "import.packSize",
  estimatedDailySales: "import.estimatedDailySales",
  safetyStock: "import.safetyStock",
  leadDays: "import.leadDays",
  priceMinor: "import.priceInvalid",
};

export async function previewImport(access: StoreAccess, input: ImportFileInput): Promise<ImportPreview> {
  requireImportPermission(access, input.kind);
  return (await parseAndValidate(access, input)).preview;
}

export async function applyImport(access: StoreAccess, input: ImportFileInput, requestId?: string): Promise<ImportResult> {
  requireImportPermission(access, input.kind);
  const { preview, products, sales } = await parseAndValidate(access, input);
  const { currency: storeCurrency } = await getDb().store.findUniqueOrThrow({ where: { id: access.storeId }, select: { currency: true } });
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
        await lockStoreRow(tx, access.storeId);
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
          const stocked: CostedMovement[] = [];
          for (const p of products) {
            const { priceMinor, priceCurrency, estimatedDailySales, ...rest } = p.input;
            delete rest.priceVnd; // the parser always fills priceMinor
            const row = await tx.product.create({
              data: {
                ...rest,
                storeId: access.storeId,
                priceMinor: priceMinor == null ? null : BigInt(priceMinor),
                priceCurrency: priceCurrency ?? storeCurrency,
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
              const movement = await applyMovement(tx, {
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
              stocked.push({ movement });
            } else if (p.openingQty === 0) {
              await tx.inventoryBalance.create({ data: { storeId: access.storeId, productId: row.id, onHand: 0 } });
            }
          }
          await recordCosts(tx, access.storeId, stocked);
        } else {
          const ids = sales.map(() => randomUUID());
          await tx.dailySale.createMany({
            data: sales.map((s, i) => ({
              id: ids[i]!,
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
          await tx.saleAmount.createMany({
            data: sales.flatMap((s, i) =>
              s.amount
                ? [{ storeId: access.storeId, productId: s.productId, saleId: ids[i]!, qty: s.qty, currency: s.amount.currency, unitPriceMinor: s.amount.unitPrice, grossMinor: s.amount.gross, discountMinor: s.amount.discount, netMinor: s.amount.net, source: "CSV", actorId: access.userId }]
                : [],
            ),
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
