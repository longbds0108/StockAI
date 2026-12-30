/** Fixed lists and limits. No validation library here: screens in the browser import them. */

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
export const ASSIGNABLE_ROLES = ["MANAGER", "STAFF", "VIEWER"] as const;

export const IMPORT_KINDS = ["PRODUCTS", "SALES"] as const;
export type ImportKindValue = (typeof IMPORT_KINDS)[number];

/** Template headers from spec §4 (order matters for the downloadable template). */
export const PRODUCT_CSV_COLUMNS = ["sku", "name", "barcode", "base_unit", "pack_size", "opening_qty", "estimated_daily_sales", "lead_days", "safety_stock", "price_usdc"] as const;
export const SALES_CSV_COLUMNS = ["sku", "date", "qty", "unit_price_usdc", "discount_usdc", "source", "stockout_flag"] as const;

export const ASSISTANT_QUESTION_MAX = 500;
/** App pages an answer may point to. The model picks from this list; it never writes a link itself. */
export const ASSISTANT_PAGES = ["recommendations", "risk", "forecast", "inventory", "products", "sales", "orders", "incoming", "documents"] as const;
