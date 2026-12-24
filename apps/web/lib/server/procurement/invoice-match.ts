import { foldVi } from "@stockai/domain";

/**
 * Same-delivery rule between an invoice (M1 OCR draft) and a purchase order (ADR-003). Both sides use this one
 * function, so an invoice that is judged "the same delivery" when it is confirmed is also judged so at receipt.
 * Matching: the supplier name agrees after folding (an invoice without a supplier name cannot be ruled out) and the
 * two share at least one product. Limitation: spelling variants of one supplier name are different suppliers here;
 * the owner then links the invoice explicitly or records a reason.
 */
export const UNLINKED_REASON_MIN_LENGTH = 10;

export function supplierKey(name: string | null | undefined): string {
  return name ? foldVi(name).replace(/[^a-z0-9]+/g, "") : "";
}

export function supplierCompatible(orderSupplierName: string, invoiceSupplierName: string | null | undefined): boolean {
  const inv = supplierKey(invoiceSupplierName);
  if (!inv) return true;
  return supplierKey(orderSupplierName) === inv;
}

export function sharesProduct(a: Iterable<string>, b: Iterable<string>): boolean {
  const set = new Set(a);
  for (const x of b) if (set.has(x)) return true;
  return false;
}
