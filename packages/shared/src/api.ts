import { z } from "zod";
import { CURRENCY_CODES, DEFAULT_CURRENCY, LEGACY_CURRENCY } from "./currency";
import { countryProfile, isCountryCode, isLocaleTag, isTimeZone, UNIT_SYSTEMS } from "./region";

/* ---------- Envelopes ---------- */
export type ApiSuccess<T> = { data: T; meta: { requestId: string; nextCursor?: string | null } };
export type ApiFailure = { error: { code: string; message: string; details?: unknown; requestId: string } };

/* ---------- Enums (mirrors DB enums) ---------- */
export const STORE_MODES = ["WEB2_VND", "ARC_TESTNET"] as const;
export const STORE_CATEGORIES = [
  "GROCERY",
  "PHARMACY",
  "CAFE_BAKERY",
  "BEAUTY",
  "STATIONERY",
  "HOUSEHOLD",
  "OTHER",
] as const;
export const ROLES = ["OWNER", "MANAGER", "STAFF", "VIEWER"] as const;
export const ASSIGNABLE_ROLES = ["MANAGER", "STAFF", "VIEWER"] as const;

/* ---------- Shared pieces ---------- */
const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const nonNegInt = (max = 1_000_000) => z.number().int().min(0).max(max);

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
});

/* ---------- Stores ---------- */
export const currencySchema = z.enum(CURRENCY_CODES);
const countrySchema = z.string().refine(isCountryCode, "Unknown country");
const regionFields = {
  country: countrySchema,
  locale: z.string().refine(isLocaleTag, "Unsupported language or region"),
  timezone: z.string().refine(isTimeZone, "Unknown time zone"),
  currency: currencySchema,
  unitSystem: z.enum(UNIT_SYSTEMS),
};

/**
 * A new store: English and USDC unless the owner chooses otherwise; the country suggests the rest. A request with
 * the Vietnamese time zone and no country comes from a client older than ADR-005 and keeps what it always got:
 * Vietnam, Vietnamese, VND.
 */
export const createStoreSchema = z
  .object({ name: trimmed(1, 80), category: z.enum(STORE_CATEGORIES), mode: z.enum(STORE_MODES).default("WEB2_VND") })
  .extend(z.object(regionFields).partial().shape)
  .transform((v) => {
    const legacy = v.country === undefined && v.timezone === "Asia/Ho_Chi_Minh";
    const profile = countryProfile(legacy ? "VN" : v.country);
    return {
      name: v.name,
      category: v.category,
      mode: v.mode,
      country: v.country ?? (legacy ? "VN" : null),
      locale: v.locale ?? profile.locale,
      timezone: v.timezone ?? profile.timezone,
      currency: v.currency ?? (legacy ? LEGACY_CURRENCY : DEFAULT_CURRENCY),
      unitSystem: v.unitSystem ?? profile.unitSystem,
    };
  });
export type CreateStoreInput = z.output<typeof createStoreSchema>;

export const updateStoreSchema = z
  .object({ name: trimmed(1, 80), category: z.enum(STORE_CATEGORIES), ...regionFields })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

/* ---------- Members ---------- */
export const addMemberSchema = z.object({
  email: z.email().trim().toLowerCase().max(254),
  role: z.enum(ASSIGNABLE_ROLES),
});
export const updateMemberSchema = z
  .object({ role: z.enum(ASSIGNABLE_ROLES), active: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

/* ---------- Products (metadata only; stock lives in the ledger, M1) ---------- */
const productFields = {
  sku: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, "SKU may contain letters, digits, dot, dash and underscore"),
  name: trimmed(1, 120),
  barcode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{4,64}$/, "Barcode must be 4–64 letters or digits")
    .nullable()
    .optional(),
  baseUnit: trimmed(1, 20),
  packSize: z.number().int().min(1).max(10_000),
  /** Owner estimate, up to 3 decimals, as a decimal string. */
  estimatedDailySales: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,3})?$/, "Use a number with up to 3 decimals")
    .nullable()
    .optional(),
  safetyStock: nonNegInt(),
  leadDays: nonNegInt(365),
  minQty: nonNegInt().nullable().optional(),
  maxQty: nonNegInt().nullable().optional(),
  /** Minimum order quantity in base units (supplier MOQ, entered by hand until M3); null = none. */
  moq: nonNegInt().nullable().optional(),
  /** Days between two orders (review period), used by the order-up-to level. */
  reviewDays: z.number().int().min(1).max(90).optional(),
  /** Minor units of priceCurrency as a digit string; the currency defaults to the store's. */
  priceMinor: z.string().trim().regex(/^\d{1,18}$/).nullable().optional(),
  priceCurrency: currencySchema.optional(),
  /** Whole dong as a digit string (the key before ADR-005; sets the price currency to VND). */
  priceVnd: z.string().trim().regex(/^\d{1,15}$/).nullable().optional(),
};

const onePrice = (v: { priceMinor?: string | null; priceVnd?: string | null; priceCurrency?: string }) =>
  v.priceVnd == null || (v.priceMinor == null && (v.priceCurrency === undefined || v.priceCurrency === LEGACY_CURRENCY));
const ONE_PRICE = { message: "Send one price; priceVnd is only for VND", path: ["priceVnd"] };
const minMaxOk = (v: { minQty?: number | null; maxQty?: number | null }) =>
  v.minQty == null || v.maxQty == null || v.minQty <= v.maxQty;

export const createProductSchema = z
  .object({
    ...productFields,
    safetyStock: productFields.safetyStock.default(0),
    leadDays: productFields.leadDays.default(1),
    packSize: productFields.packSize.default(1),
    reviewDays: z.number().int().min(1).max(90).default(7),
  })
  .refine(minMaxOk, { message: "Min must not exceed max", path: ["minQty"] })
  .refine(onePrice, ONE_PRICE);
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .object({ ...productFields, active: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update")
  .refine(minMaxOk, { message: "Min must not exceed max", path: ["minQty"] })
  .refine(onePrice, ONE_PRICE);
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

/* ---------------- Inventory (M1) ---------------- */

/** Kept in sync with @stockai/domain MANUAL_MOVEMENT_TYPES (checked by a test). */
export const MANUAL_MOVEMENT_TYPES = ["OPENING", "RECEIPT", "SALE", "SHRINKAGE", "CUSTOMER_RETURN", "SUPPLIER_RETURN"] as const;
const MAX_QTY = 1_000_000;
/** Allowed clock skew for "happened at" timestamps sent by a device. */
const FUTURE_SKEW_MS = 5 * 60 * 1000;

const happenedAt = z
  .string()
  .datetime({ offset: true })
  .refine((v) => new Date(v).getTime() <= Date.now() + FUTURE_SKEW_MS, "Cannot be in the future");

/** minor units of the currency named next to it */
const moneyMinor = z.string().trim().regex(/^\d{1,15}$/, "Minor units as digits");

export const recordMovementSchema = z
  .object({
    productId: z.uuid(),
    type: z.enum(MANUAL_MOVEMENT_TYPES),
    qty: z.number().int().positive().max(MAX_QTY),
    reason: z.string().trim().max(500).optional(),
    happenedAt: happenedAt.optional(),
    /** goods in and opening stock: what this quantity cost in total. Customer return: what was refunded. Left out = not known. */
    amount: z.object({ minor: moneyMinor, currency: currencySchema }).optional(),
  })
  .refine((v) => !v.amount || ["RECEIPT", "OPENING", "CUSTOMER_RETURN"].includes(v.type), { message: "This movement has no amount", path: ["amount"] })
  .refine((v) => v.type !== "SHRINKAGE" || (v.reason?.length ?? 0) > 0, { message: "Reason required for shrinkage", path: ["reason"] });
export type RecordMovementInput = z.infer<typeof recordMovementSchema>;

export const recordCountSchema = z.object({
  productId: z.uuid(),
  countedQty: z.number().int().min(0).max(MAX_QTY),
  /** the balance version the counter saw; 0 when the product had no stock record yet */
  expectedVersion: z.number().int().min(0),
  countedAt: happenedAt.optional(),
});
export type RecordCountInput = z.infer<typeof recordCountSchema>;

export const correctMovementSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type CorrectMovementInput = z.infer<typeof correctMovementSchema>;

/* ---------------- CSV import (M1.3) ---------------- */

export const IMPORT_KINDS = ["PRODUCTS", "SALES"] as const;
export type ImportKindValue = (typeof IMPORT_KINDS)[number];

/** The file travels as UTF-8 text; size and row limits are checked on the server. */
export const importFileSchema = z.object({
  kind: z.enum(IMPORT_KINDS),
  fileName: z.string().trim().min(1).max(200),
  content: z.string().min(1),
});
export type ImportFileInput = z.infer<typeof importFileSchema>;

/** Template headers from spec §4 (order matters for the downloadable template). */
export const PRODUCT_CSV_COLUMNS = ["sku", "name", "barcode", "base_unit", "pack_size", "opening_qty", "estimated_daily_sales", "lead_days", "safety_stock", "price", "price_currency"] as const;
/** Same file with the column stores in Vietnam already use. Both are accepted everywhere. */
export const PRODUCT_CSV_COLUMNS_VND = [...PRODUCT_CSV_COLUMNS.slice(0, -2), "price_vnd"] as const;
export const SALES_CSV_COLUMNS = ["sku", "date", "qty", "unit_price", "discount", "currency", "source", "stockout_flag"] as const;

/* ---------------- Documents / OCR review (M1.5) ---------------- */

export const documentLineSchema = z.object({
  /** index into the OCR lines this row came from; null for a row the person added */
  sourceIndex: z.number().int().min(0).max(500).nullable(),
  rawName: z.string().trim().min(1).max(200),
  productId: z.uuid().nullable(),
  qty: z.number().positive().max(1_000_000),
  unit: z.string().trim().max(20).nullable(),
  /** base units (product unit) per invoice unit, e.g. 24 lon per thùng */
  unitsPerUnit: z.number().int().min(1).max(10_000),
  unitCostMinor: moneyMinor.nullable(),
  lineTotalMinor: moneyMinor.nullable(),
  include: z.boolean(),
});
export type DocumentLineInput = z.infer<typeof documentLineSchema>;

export const documentDraftSchema = z.object({
  supplierName: z.string().trim().max(160).nullable(),
  invoiceNumber: z.string().trim().max(40).nullable(),
  documentDate: z.iso.date().nullable(),
  /** the invoice's own currency; left out = as read from the document */
  currency: currencySchema.optional(),
  totalMinor: moneyMinor.nullable(),
  shippingFeeMinor: moneyMinor.nullable(),
  lines: z.array(documentLineSchema).max(200),
});
export type DocumentDraftInput = z.infer<typeof documentDraftSchema>;

/** Stock changes only through included lines that name a product and come to whole base units. */
export const confirmDocumentSchema = documentDraftSchema
  .extend({
    /** the purchase order this invoice documents; goods then come from the receipt, not from this invoice */
    purchaseOrderId: z.uuid().nullable().optional(),
    /** required when the invoice matches an open order and is not linked to it: why it still adds stock */
    unlinkedReason: z.string().trim().max(300).nullable().optional(),
  })
  .superRefine((v, ctx) => {
  const included = v.lines.filter((l) => l.include);
  if (included.length === 0) ctx.addIssue({ code: "custom", path: ["lines"], message: "Include at least one line" });
  v.lines.forEach((l, i) => {
    if (!l.include) return;
    if (!l.productId) ctx.addIssue({ code: "custom", path: ["lines", i, "productId"], message: "Choose a product" });
    const base = l.qty * l.unitsPerUnit;
    if (!Number.isInteger(base)) ctx.addIssue({ code: "custom", path: ["lines", i, "qty"], message: "Quantity must come to whole units" });
    if (base > 1_000_000) ctx.addIssue({ code: "custom", path: ["lines", i, "qty"], message: "Quantity too large" });
  });
});

export const DOCUMENT_SOURCES = ["UPLOAD", "CAMERA"] as const;

/* ---------------- Daily sales without POS (M1) ---------------- */

export const dailySalesSchema = z.object({
  date: z.iso.date(),
  /** also record SALE movements so stock goes down (default on in the UI) */
  deductStock: z.boolean(),
  lines: z
    .array(
      z.object({
        productId: z.uuid(),
        qty: z.number().int().min(0).max(1_000_000),
        /** selling price of one unit that day. null = not known; left out = the shelf price, if it was already in force that day */
        unitPriceMinor: moneyMinor.nullable().optional(),
        currency: currencySchema.optional(),
        /** total discount on this product that day */
        discountMinor: moneyMinor.optional(),
      }).refine((l) => (l.unitPriceMinor == null) || l.currency !== undefined, { message: "Name the currency of the price", path: ["currency"] })
        .refine((l) => l.discountMinor === undefined || l.unitPriceMinor != null, { message: "A discount needs a price", path: ["discountMinor"] }),
    )
    .min(1)
    .max(500)
    .refine((ls) => new Set(ls.map((l) => l.productId)).size === ls.length, "Each product once"),
});
export type DailySalesInput = z.infer<typeof dailySalesSchema>;

/* ---------- Revenue and cost (M3.2 hardening) ---------- */
const amountReason = z.string().trim().min(3).max(300);

/** One recorded sale or customer return. expectedRevision: what the person saw (0 = no amount yet). A change needs a reason. */
export const saleAmountSchema = z
  .object({
    saleId: z.uuid().optional(),
    movementId: z.uuid().optional(),
    currency: currencySchema,
    /** a sale: price of one unit. A return: the total refund. */
    amountMinor: moneyMinor,
    discountMinor: moneyMinor.optional(),
    expectedRevision: z.number().int().min(0),
    reason: amountReason.optional(),
  })
  .refine((v) => (v.saleId === undefined) !== (v.movementId === undefined), { message: "Name one sale or one return", path: ["saleId"] })
  .refine((v) => v.movementId === undefined || v.discountMinor === undefined, { message: "A refund has no discount", path: ["discountMinor"] })
  .refine((v) => v.expectedRevision === 0 || v.reason !== undefined, { message: "Enter a reason", path: ["reason"] });
export type SaleAmountInput = z.infer<typeof saleAmountSchema>;

/** Fills in the price of one product's sales that have none, over a range of days. Never changes an existing price. */
export const missingPricesSchema = z.object({
  productId: z.uuid(),
  from: z.iso.date(),
  to: z.iso.date(),
  unitPriceMinor: moneyMinor,
  currency: currencySchema,
}).refine((v) => v.from <= v.to, { message: "The first day is after the last", path: ["from"] });
export type MissingPricesInput = z.infer<typeof missingPricesSchema>;

/** The cost of the stock on hand: costMinor for every perUnits units. */
export const productCostSchema = z.object({
  costMinor: moneyMinor,
  perUnits: z.number().int().min(1).max(1_000_000),
  currency: currencySchema,
  reason: amountReason,
});
export type ProductCostInput = z.infer<typeof productCostSchema>;

/* ---------- Assistant (read-only) ---------- */
export const ASSISTANT_QUESTION_MAX = 500;
/** App pages an answer may point to. The model picks from this list; it never writes a link itself. */
export const ASSISTANT_PAGES = ["recommendations", "risk", "forecast", "inventory", "products", "sales", "orders", "incoming", "documents"] as const;
export const askAssistantSchema = z.object({
  question: trimmed(2, ASSISTANT_QUESTION_MAX),
  /** earlier turns of this chat, kept by the browser only */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: trimmed(1, 2000) })).max(6).default([]),
  /** the person has seen that store figures go to the model's provider */
  consent: z.literal(true),
});
export type AskAssistantInput = z.infer<typeof askAssistantSchema>;
