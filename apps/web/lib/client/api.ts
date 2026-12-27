"use client";

import { useRef } from "react";

export type ApiError = { code: string; message: string; details?: { path: string; message: string }[] | { reason?: string; documentId?: string } };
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
  opts: { key: string; ifMatch?: number; /** supplier link token: sent as a header, never in the URL */ bearer?: string; /** the owner's short-lived Circle token: a header, so it is never part of a stored request */ walletToken?: string },
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: {
        "content-type": "application/json",
        "idempotency-key": opts.key,
        ...(opts.ifMatch ? { "if-match": String(opts.ifMatch) } : {}),
        ...(opts.walletToken ? { "x-circle-user-token": opts.walletToken } : {}),
        ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}),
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

/** Above this size the file goes straight to storage: Vercel refuses request bodies over 4.5 MB. */
const DIRECT_UPLOAD_BYTES = 4 * 1024 * 1024;
const CANCELLED = { ok: false, error: { code: "CANCELLED", message: "Cancelled" } } as const;

/** Sends a body with XMLHttpRequest: fetch cannot tell how much of an upload has left the browser. */
function sendWithProgress(method: "POST" | "PUT", url: string, headers: Record<string, string>, body: XMLHttpRequestBodyInit, opts: { onProgress?: (part: number) => void; signal?: AbortSignal }) {
  return new Promise<{ ok: boolean; text: string }>((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error("aborted"));
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress?.(e.loaded / e.total);
    xhr.upload.onload = () => opts.onProgress?.(1);
    xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, text: xhr.responseText });
    xhr.onerror = xhr.onabort = () => reject(new Error("not sent"));
    xhr.onloadend = () => opts.signal?.removeEventListener("abort", abort);
    opts.signal?.addEventListener("abort", abort);
    xhr.send(body);
  });
}

type DirectUpload = { mode: "multipart" } | { mode: "direct"; uploadId: string; url: string; headers: Record<string, string> };

/**
 * Uploads one file (invoice or delivery evidence) and returns the saved document. Small files go through the app;
 * large ones go to private storage with a short-lived signed URL, and the server then checks and accepts them.
 */
export async function apiUpload<T>(
  storeId: string,
  file: File,
  opts: {
    purpose: "INVOICE" | "EVIDENCE";
    key: string;
    fields?: Record<string, string>;
    /** 0 to 1: the part of the file that has really left the browser. 1 does not mean that the server accepted it. */
    onProgress?: (part: number) => void;
    /** stops the upload; the result is then the error CANCELLED */
    signal?: AbortSignal;
  },
): Promise<ApiResult<T>> {
  const base = `/api/v1/stores/${storeId}`;
  if (file.size > DIRECT_UPLOAD_BYTES) {
    const begun = await apiWrite<DirectUpload>("POST", `${base}/uploads`, { purpose: opts.purpose, size: file.size, contentType: file.type, fileName: file.name }, { key: crypto.randomUUID() });
    if (opts.signal?.aborted) return CANCELLED;
    if (!begun.ok) return begun;
    if (begun.data.mode === "direct") {
      try {
        // this request leaves the app: no cookies (withCredentials stays off), and never the path of the page
        const put = await sendWithProgress("PUT", begun.data.url, begun.data.headers, file, opts);
        if (!put.ok) return { ok: false, error: { code: "SERVICE_UNAVAILABLE", message: "Storage refused the upload" } };
      } catch {
        return opts.signal?.aborted ? CANCELLED : { ok: false, error: { code: "NETWORK", message: "Network error" } };
      }
      return apiWrite<T>("POST", `${base}/uploads/${begun.data.uploadId}/complete`, opts.fields ?? {}, { key: opts.key });
    }
  }
  const url = `${base}/${opts.purpose === "EVIDENCE" ? "evidence" : "documents"}`;
  try {
    const form = new FormData();
    form.set("file", file);
    for (const [k, v] of Object.entries(opts.fields ?? {})) form.set(k, v);
    const res = await sendWithProgress("POST", url, { "idempotency-key": opts.key }, form, opts);
    const json = parseJson(res.text);
    if (res.ok && json && "data" in json) return { ok: true, data: json.data as T };
    return { ok: false, error: json?.error ?? { code: "INTERNAL", message: "Unexpected response" } };
  } catch {
    return opts.signal?.aborted ? CANCELLED : { ok: false, error: { code: "NETWORK", message: "Network error" } };
  }
}

function parseJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Field paths that failed validation, e.g. {"sku": true}. */
export const fieldErrors = (e?: ApiError) =>
  Object.fromEntries((Array.isArray(e?.details) ? e.details : []).map((d) => [d.path.split(".")[0] ?? d.path, true])) as Record<string, boolean>;
