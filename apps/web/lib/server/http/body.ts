import { AppError } from "@stockai/shared";

/** A JSON object body. Field types are checked by the service that uses them. */
export function objectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("VALIDATION_FAILED", "Expected a JSON object", [{ path: "", message: "Expected an object" }]);
  }
  return body as Record<string, unknown>;
}

export function stringOrNull(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
