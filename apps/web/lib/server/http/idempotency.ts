import { AppError } from "@stockai/shared";
import { isUniqueViolation } from "@stockai/db";
import { getDb } from "../db";

export type StoredResponse = { status: number; body: unknown; replayed: boolean };

/**
 * Runs `execute` at most once per (user, key). Same key + same request returns the
 * stored response; same key + different request is a conflict. Server errors
 * release the key so the client can retry with it.
 */
export async function withIdempotency(
  userId: string,
  key: string,
  scope: string,
  requestHash: string,
  execute: () => Promise<{ status: number; body: unknown }>,
): Promise<StoredResponse> {
  const db = getDb();
  try {
    await db.idempotencyRecord.create({
      data: { userId, key, scope, requestHash, status: "IN_PROGRESS" },
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const existing = await db.idempotencyRecord.findUnique({ where: { userId_key: { userId, key } } });
    if (!existing) throw new AppError("IDEMPOTENCY_IN_PROGRESS", "Request is being processed, retry shortly");
    if (existing.scope !== scope || existing.requestHash !== requestHash) {
      throw new AppError("IDEMPOTENCY_CONFLICT", "Idempotency-Key was already used for a different request");
    }
    if (existing.status === "IN_PROGRESS" || existing.responseStatus == null) {
      throw new AppError("IDEMPOTENCY_IN_PROGRESS", "Request is being processed, retry shortly");
    }
    return { status: existing.responseStatus, body: existing.responseBody, replayed: true };
  }

  let result: { status: number; body: unknown };
  try {
    result = await execute();
  } catch (err) {
    await db.idempotencyRecord.delete({ where: { userId_key: { userId, key } } }).catch(() => undefined);
    throw err;
  }

  if (result.status >= 500) {
    await db.idempotencyRecord.delete({ where: { userId_key: { userId, key } } }).catch(() => undefined);
  } else {
    await db.idempotencyRecord.update({
      where: { userId_key: { userId, key } },
      data: { status: "COMPLETED", responseStatus: result.status, responseBody: result.body as never },
    });
  }
  return { ...result, replayed: false };
}
