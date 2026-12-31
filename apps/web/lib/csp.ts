/**
 * Content security policy of the pages (ADR-011). Only reported for now: browsers write what would be blocked in their
 * console and block nothing. ADR-011 lists what has to happen before it is enforced.
 */
export function contentSecurityPolicy(development: boolean): string {
  const policy: Record<string, string[]> = {
    "default-src": ["'self'"],
    // inline: Next's own data scripts and lib/client/early-press.tsx. eval: React's development build only
    "script-src": ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : [])],
    // style attributes of React and of the moving parts
    "style-src": ["'self'", "'unsafe-inline'"],
    // blob: the preview of a chosen photo; data: a small icon in globals.css
    "img-src": ["'self'", "blob:", "data:"],
    "font-src": ["'self'"],
    // large files go straight to Cloudflare R2 with a signed address. The chain is read by the server, and a wallet
    // extension sends by itself, so no RPC address is needed here
    "connect-src": ["'self'", "https://*.r2.cloudflarestorage.com"],
    "worker-src": ["'self'"],
    // Circle's window for the owner's wallet, and the original document, which is a page of ours
    "frame-src": ["'self'", "https://pw-auth.circle.com"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // "Continue with Google" is a form whose answer leads there
    "form-action": ["'self'", "https://accounts.google.com"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(policy).map(([name, sources]) => `${name} ${sources.join(" ")}`).join("; ");
}
