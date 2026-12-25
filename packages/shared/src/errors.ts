export const ERROR_STATUS = {
  VALIDATION_FAILED: 422,
  BAD_REQUEST: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CSRF_REJECTED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  INVOICE_MATCHES_ORDER: 409,
  INVOICE_SUPPLIER_MISMATCH: 422,
  INVOICE_ALREADY_IN_STOCK: 409,
  /** the store is busy (lock wait or pool wait expired); safe to retry after a short pause */
  BUSY: 503,
  /** the database or the file storage cannot be reached right now; nothing was changed; safe to retry */
  SERVICE_UNAVAILABLE: 503,
  /** a direct upload was not finished in time, or was already used */
  UPLOAD_EXPIRED: 410,
  IDEMPOTENCY_CONFLICT: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,
  SKU_TAKEN: 409,
  BARCODE_TAKEN: 409,
  ALREADY_MEMBER: 409,
  INSUFFICIENT_STOCK: 409,
  OPENING_EXISTS: 409,
  ALREADY_CORRECTED: 409,
  /** the product was counted after this movement: the count already made up for a wrong quantity, so reversing it would do so twice */
  COUNTED_SINCE: 409,
  IMPORT_DUPLICATE: 409,
  IMPORT_INVALID: 422,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_FILE: 415,
  DOCUMENT_DUPLICATE: 409,
  DUPLICATE_INVOICE: 409,
  DOCUMENT_STATE: 409,
  DAILY_SALE_EXISTS: 409,
  RATE_LIMITED: 429,
  FEATURE_DISABLED: 403,
  ARC_ONLY: 400,
  PASSKEY_INVALID: 400,
  WALLET_ADDRESS_MISMATCH: 409,
  UPSTREAM_UNAVAILABLE: 502,
  /** the language model did not answer usefully; nothing was changed; safe to ask again */
  ASSISTANT_UNAVAILABLE: 503,
  INTERNAL: 500,
  NOT_READY: 503,
  // M3 procurement
  GONE: 410,
  SUPPLIER_NAME_TAKEN: 409,
  INVALID_TRANSITION: 409,
  ORDER_NOT_EDITABLE: 409,
  QUOTE_NOT_CONFIRMED: 409,
  QUOTE_EXPIRED: 409,
  QUOTE_SUPERSEDED: 409,
  BELOW_MOQ: 422,
  DUPLICATE_OPEN_ORDER: 409,
  APPROVAL_STALE: 409,
  CANCEL_HAS_RECEIPTS: 409,
  DUPLICATE_RECEIPT: 409,
  RECEIPT_EXCEEDS_OPEN: 409,
  LINK_INVALID: 404,
  LINK_EXPIRED: 410,
  LINK_REVOKED: 410,
  LINK_STALE: 410,
  CONFIRMATION_EXISTS: 409,
  DISPUTE_NOT_ALLOWED: 409,
  DISPUTE_ALREADY_OPEN: 409,
  DISPUTE_NOT_OPEN: 409,
  ESCROW_NOT_AVAILABLE: 403,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** Expected, user-facing error. Message must never contain secrets. */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.status = ERROR_STATUS[code];
  }
}

export const notFound = (what = "Resource") => new AppError("NOT_FOUND", `${what} not found`);
export const forbidden = (message = "You do not have permission for this action") =>
  new AppError("FORBIDDEN", message);
