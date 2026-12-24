import { z } from "zod";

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
export const createStoreSchema = z.object({
  name: trimmed(1, 80),
  category: z.enum(STORE_CATEGORIES),
  mode: z.enum(STORE_MODES).default("WEB2_VND"),
  timezone: z.literal("Asia/Ho_Chi_Minh").default("Asia/Ho_Chi_Minh"),
});
export type CreateStoreInput = z.infer<typeof createStoreSchema>;

export const updateStoreSchema = z
  .object({ name: trimmed(1, 80), category: z.enum(STORE_CATEGORIES) })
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
  /** Whole dong as a digit string. */
  priceVnd: z.string().trim().regex(/^\d{1,15}$/).nullable().optional(),
};

const minMaxOk = (v: { minQty?: number | null; maxQty?: number | null }) =>
  v.minQty == null || v.maxQty == null || v.minQty <= v.maxQty;

export const createProductSchema = z
  .object({
    ...productFields,
    safetyStock: productFields.safetyStock.default(0),
    leadDays: productFields.leadDays.default(1),
    packSize: productFields.packSize.default(1),
  })
  .refine(minMaxOk, { message: "Min must not exceed max", path: ["minQty"] });
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .object({ ...productFields, active: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update")
  .refine(minMaxOk, { message: "Min must not exceed max", path: ["minQty"] });
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
