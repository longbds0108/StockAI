"use client";

import { useRef } from "react";

export type ApiError = { code: string; message: string; details?: { path: string; message: string }[] };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/**
 * One Idempotency-Key per logical submission: a retry of the same payload reuses
 * the key (so double-clicks and network retries never create duplicates); a changed
 * payload gets a fresh key.
 */
export function useIdempotencyKey() {
  const last = useRef<{ payload: string; key: string } | null>(null);
  return {
    keyFor(payload: string) {
      if (!last.current || last.current.payload !== payload) {
        last.current = { payload, key: crypto.randomUUID() };
      }
      return last.current.key;
    },
    reset() {
      last.current = null;
    },
  };
}

export async function apiWrite<T>(
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  body: unknown,
  opts: { key: string; ifMatch?: number },
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: {
        "content-type": "application/json",
        "idempotency-key": opts.key,
        ...(opts.ifMatch ? { "if-match": String(opts.ifMatch) } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json && "data" in json) return { ok: true, data: json.data as T };
    return { ok: false, error: json?.error ?? { code: "INTERNAL", message: "Unexpected response" } };
  } catch {
    return { ok: false, error: { code: "NETWORK", message: "Network error" } };
  }
}

/** multipart upload of one file (evidence, invoices). The browser sets the boundary; the key is one per file. */
export async function apiUpload<T>(url: string, file: File, opts: { key: string }): Promise<ApiResult<T>> {
  try {
    const form = new FormData();
    form.set("file", file);
    const res = await fetch(url, { method: "POST", headers: { "idempotency-key": opts.key }, body: form, credentials: "same-origin" });
    const json = await res.json().catch(() => null);
    if (res.ok && json && "data" in json) return { ok: true, data: json.data as T };
    return { ok: false, error: json?.error ?? { code: "INTERNAL", message: "Unexpected response" } };
  } catch {
    return { ok: false, error: { code: "NETWORK", message: "Network error" } };
  }
}

/** Field paths that failed validation, e.g. {"sku": true}. */
export const fieldErrors = (e?: ApiError) =>
  Object.fromEntries((e?.details ?? []).map((d) => [d.path.split(".")[0] ?? d.path, true])) as Record<string, boolean>;
