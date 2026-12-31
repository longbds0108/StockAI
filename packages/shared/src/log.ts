/**
 * Logging without secrets (ADR-004). Everything written to stdout or stderr on Vercel or Railway is kept by the
 * platform, so credentials and bearer tokens are removed here, in one place, before a line is printed.
 */
const RULES: [RegExp, string][] = [
  // connection strings and any URL with a password
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[redacted]@"],
  // presigned URLs: the query string is the credential
  [/(https?:\/\/[^\s"'?]+)\?[^\s"']*X-Amz-[^\s"']*/gi, "$1?[redacted]"],
  // supplier links, old (path) and new (fragment) form
  [/(\/supplier(?:-links)?[/#])[A-Za-z0-9_-]{20,}/g, "$1[redacted]"],
  // the address of an RPC provider, as viem prints it: the key is in its path or query. The host stays.
  [/(URL: (?:https?|wss?):\/\/)(?:[^\s"'\\/@]*@)?([^\s"'\\/?#]+)[^\s"'\\]*/g, "$1$2/[redacted]"],
  // sign-in links and OAuth callbacks
  [/([?&](?:token|code|state|email|sig|signature|key|secret)=)[^&\s"']+/gi, "$1[redacted]"],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]"],
  // a bare 256-bit base64url token (43 characters); longer hex digests are not touched
  [/(?<![A-Za-z0-9_-])(?![0-9a-f]{43}(?![A-Za-z0-9_-]))[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, "[redacted]"],
];

/** The parts of ARC_RPC_URL that can be a key: errors quote the address in many ways, and a provider can quote the key alone. */
function rpcSecrets(): string[] {
  const url = process.env.ARC_RPC_URL;
  if (!url || !URL.canParse(url)) return [];
  const u = new URL(url);
  const parts = [u.username, u.password, ...u.pathname.split("/"), ...u.search.slice(1).split(/[&=]/), u.hash.slice(1)];
  const plain = parts.map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  // short parts are words such as "v2" or "rpc"; the longest first, so that no rest of a key stays
  return [...new Set([...parts, ...plain])].filter((p) => p.length >= 8).sort((a, b) => b.length - a.length);
}

export function redact(text: string): string {
  const known = rpcSecrets().reduce((t, secret) => t.replaceAll(secret, "[redacted]"), text);
  return RULES.reduce((t, [re, to]) => t.replace(re, to), known);
}

/** First line of an error, redacted and bounded. Never a stack, a query or its parameters. */
export function safeErrorMessage(err: unknown, max = 300): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : typeof err === "string" ? err : "unknown error";
  return redact(raw.replace(/\s+/g, " ").trim()).slice(0, max);
}

export type LogLevel = "info" | "warn" | "error";

/** One JSON object per line, which both platforms parse and index. */
export function logEvent(level: LogLevel, msg: string, meta: Record<string, unknown> = {}) {
  const line = redact(JSON.stringify({ level, at: new Date().toISOString(), msg, ...meta }));
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}
