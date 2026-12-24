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
  IDEMPOTENCY_CONFLICT: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,
  SKU_TAKEN: 409,
  BARCODE_TAKEN: 409,
  ALREADY_MEMBER: 409,
  INSUFFICIENT_STOCK: 409,
  OPENING_EXISTS: 409,
  ALREADY_CORRECTED: 409,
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
  INTERNAL: 500,
  NOT_READY: 503,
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
