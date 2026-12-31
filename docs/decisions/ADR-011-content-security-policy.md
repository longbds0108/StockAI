# ADR-011: Content security policy, reported first

- **Status: accepted for the reporting stage, 2026-12-31.** Enforcing it is a separate decision of the owner.
- The policy is in `apps/web/lib/csp.ts` and is sent as `Content-Security-Policy-Report-Only` by `next.config.ts` for every path except the private document file. That route keeps its own **enforced** policy (`lib/server/http/route.ts`), unchanged.

## 1. What the pages need, found in the code

| Directive | Allowed beside our own origin | Why |
|---|---|---|
| `script-src` | `'unsafe-inline'`; `'unsafe-eval'` in development only | Next writes its page data as inline scripts, different on every page. `lib/client/early-press.tsx` is one more inline script, always the same. React's development build uses `eval` |
| `style-src` | `'unsafe-inline'` | Style attributes set by React |
| `img-src` | `blob:`, `data:` | Preview of a chosen photo; a small icon in `globals.css` |
| `connect-src` | `https://*.r2.cloudflarestorage.com` | Large files go straight to R2 with a signed address |
| `frame-src` | `https://pw-auth.circle.com` | Circle's window for the owner's wallet. The SDK itself is in our bundle; the Google, Facebook and Apple parts of it are not used |
| `form-action` | `https://accounts.google.com` | "Continue with Google" is a form that ends there |
| `worker-src` | nothing | The moving picture on the front page runs in a worker of our own |

**No RPC address is needed.** The pages never ask the chain: the server does, and a wallet extension sends through its own connection.

## 2. What this stage does and does not do

- It blocks nothing and protects nobody yet. A misfit appears in the browser's console; there is no place that collects reports.
- With `'unsafe-inline'` in `script-src`, an injected inline script would not even be reported. That is deliberate for now: without a nonce every page would report Next's own scripts and hide the real misfits.
- `X-Frame-Options: DENY` stays the protection against framing.

## 3. Before it is enforced

1. **Nonce for scripts.** Make one per request in `proxy.ts` (Next's guide "Content Security Policy"), pass the policy on in the request so that Next puts the nonce on its own scripts, and give it to the script in `early-press.tsx` (or allow that one by its SHA-256). Then remove `'unsafe-inline'` from `script-src`. All pages are rendered per request already, which a nonce needs. Measure the added time: the proxy runs before every page.
2. **Name the R2 address.** Any R2 account fits the pattern, so injected code could send data to another one. Use the exact origin of `STORAGE_ENDPOINT`. It contains the account id of Cloudflare, which is no credential but would then be readable by every visitor: the owner decides. `next.config.ts` reads it when the app is **built**.
3. **Try with real services on the live site**, with the console open, while it is only reported: Circle's window (code, creation, confirmation), a file above 4.5 MB to R2, Google sign-in, the supplier's and the resolver's page with a wallet extension. The automated test covers none of these four.
4. **Safari and Firefox**, on a phone too. Only Chrome is tested.
5. Decide whether reports are collected, and where. A public address that takes them needs a rate limit, and reports can contain page addresses.
6. Then send `Content-Security-Policy` instead, and keep the report-only header for the next, stricter version. `e2e/csp.spec.ts` has to stay green.
