import { randomUUID } from "node:crypto";
import { isDatabaseUnavailable } from "@stockai/db";
import { StorageError } from "@stockai/documents/storage";
import { AppError, logEvent, safeErrorMessage, type ApiFailure } from "@stockai/shared";
import { ZodError } from "zod";
import { getActor, type Actor } from "../auth/actor";
import { getEnv } from "../env";
import { sha256 } from "../hash";
import { isUuid } from "../permissions/access";
import { withIdempotency } from "./idempotency";

export type RouteContext<P> = {
  req: Request;
  url: URL;
  params: P;
  requestId: string;
  actor: Actor;
  /** Parsed JSON body for writes (undefined for GET). */
  body: unknown;
};

export type RouteResult = { status?: number; data: unknown; nextCursor?: string | null };

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const REQUEST_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

/** JSON with bigint → string (money and quantities are never sent as JS numbers). */
export const toJson = (value: unknown) =>
  JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));

function json(status: number, body: unknown, requestId: string, extra?: Record<string, string>) {
  return new Response(toJson(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-request-id": requestId,
      ...extra,
    },
  });
}

function failure(err: unknown, requestId: string): { status: number; body: ApiFailure } {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: { error: { code: err.code, message: err.message, details: err.details, requestId } },
    };
  }
  if (err instanceof ZodError) {
    return {
      status: 422,
      body: {
        error: {
          code: "VALIDATION_FAILED",
          message: "Some fields are invalid",
          details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
          requestId,
        },
      },
    };
  }
  // Prisma could not obtain a pool connection in time (heavy contention): retryable, not an internal error
  // or PostgreSQL ended this transaction so that another one could go on: nothing was written, the person can try again
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "P2028" || code === "P2034" || (code === "P2010" && /40P01|40001/.test(String((err as Error).message)))) {
    return { status: 503, body: { error: { code: "BUSY", message: "The store is busy with other updates. Try again in a moment.", requestId } } };
  }
  // the database or the file storage is unreachable: say so, with a status clients and monitors can act on
  if (isDatabaseUnavailable(err) || (err instanceof StorageError && err.retryable)) {
    logEvent("error", "api.dependency_unavailable", { requestId, dependency: err instanceof StorageError ? "storage" : "database", detail: safeErrorMessage(err) });
    return { status: 503, body: { error: { code: "SERVICE_UNAVAILABLE", message: "The service is temporarily unavailable. Try again shortly.", requestId } } };
  }
  // Unexpected: log server-side without request bodies; never return internals. Tokens and URLs are redacted.
  logEvent("error", "api.unhandled", { requestId, detail: safeErrorMessage(err) });
  return { status: 500, body: { error: { code: "INTERNAL", message: "Something went wrong", requestId } } };
}

/**
 * Cookie-authenticated writes must come from our own origin.
 * Browsers always send Origin on cross-site POST/PATCH; Sec-Fetch-Site is a second signal.
 */
export function assertSameOrigin(req: Request) {
  const allowed = new URL(getEnv().APP_URL).origin;
  const origin = req.headers.get("origin");
  if (origin) {
    if (origin !== allowed) throw new AppError("CSRF_REJECTED", "Cross-site request rejected");
    return;
  }
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new AppError("CSRF_REJECTED", "Cross-site request rejected");
  }
}

async function readJson(req: Request, raw: string): Promise<unknown> {
  if (!raw) return {};
  const type = req.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw new AppError("BAD_REQUEST", "Expected application/json");
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError("BAD_REQUEST", "Malformed JSON body");
  }
}

/**
 * Wraps an authenticated /api/v1 handler: request id, CSRF, session, Idempotency-Key
 * on writes, and the {data, meta} / {error} envelopes.
 */
export function apiRoute<P extends Record<string, string> = Record<string, never>>(
  handler: (ctx: RouteContext<P>) => Promise<RouteResult>,
  opts: {
    /**
     * Set false only for writes that must not be replayed from storage (e.g. a fresh, short-lived
     * challenge, a supplier link, a signed upload URL): the response is then never persisted in
     * idempotency_records. A repeat runs again, so the handler must be safe to repeat.
     * CSRF and session checks still apply.
     */
    storeResponse?: boolean;
    /**
     * The handler reads the body itself (multipart upload). Never replayed from storage; the
     * handler must be idempotent on its own (uploads dedupe by file hash). CSRF/session still apply.
     */
    rawBody?: boolean;
  } = {},
) {
  return async (req: Request, segment: { params: Promise<P> }): Promise<Response> => {
    const incoming = req.headers.get("x-request-id");
    const requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
    try {
      const isWrite = WRITE_METHODS.has(req.method);
      if (isWrite) assertSameOrigin(req);

      const actor = await getActor();
      if (!actor) throw new AppError("UNAUTHENTICATED", "Sign in required");

      const params = (await segment.params) ?? ({} as P);
      const url = new URL(req.url);

      const run = async (body: unknown) => {
        try {
          const r = await handler({ req, url, params, requestId, actor, body });
          return {
            status: r.status ?? 200,
            body: { data: r.data, meta: { requestId, ...(r.nextCursor !== undefined ? { nextCursor: r.nextCursor } : {}) } },
          };
        } catch (err) {
          return failure(err, requestId);
        }
      };

      if (!isWrite) {
        const r = await run(undefined);
        return json(r.status, r.body, requestId);
      }

      if (opts.rawBody) {
        const r = await run(undefined);
        return json(r.status, r.body, requestId);
      }

      if (opts.storeResponse === false) {
        const raw = await req.text();
        const r = await run(await readJson(req, raw));
        return json(r.status, r.body, requestId);
      }

      const key = req.headers.get("idempotency-key");
      if (!key || !isUuid(key)) {
        throw new AppError("IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header (UUID) is required for writes");
      }
      const raw = await req.text();
      const body = await readJson(req, raw);
      const scope = `${req.method} ${url.pathname}`;
      const ifMatch = req.headers.get("if-match") ?? "";
      const requestHash = sha256(`${scope}\n${ifMatch}\n${raw}`);
      const stored = await withIdempotency(actor.userId, key, scope, requestHash, () => run(body));
      return json(stored.status, stored.body, requestId, stored.replayed ? { "idempotency-replayed": "true" } : undefined);
    } catch (err) {
      const f = failure(err, requestId);
      return json(f.status, f.body, requestId);
    }
  };
}

/** Headers for public, session-less responses that carry a bearer token in the URL (supplier links). */
export const PUBLIC_TOKEN_HEADERS = {
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "cache-control": "no-store",
} as const;

/**
 * Wraps a public handler (no session): request id, same-origin check on writes, the same envelopes, and the
 * token-page headers. Used only for routes whose authority is a bearer token (supplier confirmation links).
 */
export function publicRoute<P extends Record<string, string> = Record<string, never>>(
  handler: (ctx: { req: Request; url: URL; params: P; requestId: string; body: unknown }) => Promise<RouteResult>,
) {
  return async (req: Request, segment: { params: Promise<P> }): Promise<Response> => {
    const incoming = req.headers.get("x-request-id");
    const requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
    try {
      const isWrite = WRITE_METHODS.has(req.method);
      if (isWrite) assertSameOrigin(req);
      const params = (await segment.params) ?? ({} as P);
      const url = new URL(req.url);
      const body = isWrite ? await readJson(req, await req.text()) : undefined;
      const r = await handler({ req, url, params, requestId, body });
      return json(r.status ?? 200, { data: r.data, meta: { requestId } }, requestId, { ...PUBLIC_TOKEN_HEADERS });
    } catch (err) {
      const f = failure(err, requestId);
      return json(f.status, f.body, requestId, { ...PUBLIC_TOKEN_HEADERS });
    }
  };
}

const STREAM_CHUNK = 256 * 1024;
function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at >= bytes.byteLength) return c.close();
      c.enqueue(new Uint8Array(bytes.subarray(at, at + STREAM_CHUNK)));
      at += STREAM_CHUNK;
    },
  });
}

/** Reads `If-Match: <version>` as a positive integer, or fails with 428-style 400. */
export function requireIfMatchVersion(req: Request): number {
  const raw = (req.headers.get("if-match") ?? "").replace(/^W\//, "").replace(/"/g, "").trim();
  const v = Number(raw);
  if (!raw || !Number.isInteger(v) || v < 1) {
    throw new AppError("BAD_REQUEST", "If-Match header with the current version is required");
  }
  return v;
}

/**
 * Streams a private file (e.g. an invoice) after the handler's permission check. Errors use the
 * JSON envelope. Never cached by shared caches; can be framed only by this app (PDF preview).
 */
export function fileRoute<P extends Record<string, string>>(
  handler: (ctx: { actor: Actor; params: P; requestId: string }) => Promise<{ body: Uint8Array; contentType: string; fileName: string }>,
) {
  return async (req: Request, segment: { params: Promise<P> }): Promise<Response> => {
    const incoming = req.headers.get("x-request-id");
    const requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
    try {
      const actor = await getActor();
      if (!actor) throw new AppError("UNAUTHENTICATED", "Sign in required");
      const f = await handler({ actor, params: await segment.params, requestId });
      const ascii = f.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
      const isPdf = f.contentType === "application/pdf";
      // streamed: Vercel caps buffered responses at 4.5 MB, and a document can be 10 MB. The bytes were already
      // read and checked against their hash, so a stream can never start and then turn out to be corrupt.
      return new Response(streamOf(f.body), {
        status: 200,
        headers: {
          "content-type": f.contentType,
          "content-length": String(f.body.byteLength),
          "content-disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
          "x-frame-options": "SAMEORIGIN",
          "referrer-policy": "no-referrer",
          // Chrome's PDF viewer does not run in a sandboxed frame; images get the stricter policy
          "content-security-policy": isPdf ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; img-src 'self'; frame-ancestors 'self'; sandbox",
          "x-request-id": requestId,
        },
      });
    } catch (err) {
      const f = failure(err, requestId);
      return json(f.status, f.body, requestId);
    }
  };
}
