# ADR-011: Content security policy, reported first

- **Status: accepted for the reporting stage, 2026-12-31.** Enforcing it is a separate decision of the owner.
- The policy is in `apps/web/lib/csp.ts` and is sent as `Content-Security-Policy-Report-Only`: by `proxy.ts` for pages, with a nonce of their own (section 4), and by `next.config.ts` without a nonce for the API and files. The private document file gets neither. That route keeps its own **enforced** policy (`lib/server/http/route.ts`), unchanged.

## 1. What the pages need, found in the code

| Directive | Allowed beside our own origin | Why |
|---|---|---|
| `script-src` | a nonce, new for every page; `'unsafe-eval'` in development only | Next writes its page data as inline scripts, different on every page. `lib/client/early-press.tsx` is one more inline script, always the same. React's development build uses `eval` |
| `style-src` | `'unsafe-inline'` | Style attributes set by React |
| `img-src` | `blob:`, `data:` | Preview of a chosen photo; a small icon in `globals.css` |
| `connect-src` | `https://*.r2.cloudflarestorage.com` | Large files go straight to R2 with a signed address |
| `frame-src` | `https://pw-auth.circle.com` | Circle's window for the owner's wallet. The SDK itself is in our bundle; the Google, Facebook and Apple parts of it are not used |
| `form-action` | `https://accounts.google.com` | "Continue with Google" is a form that ends there |
| `worker-src` | nothing | The moving picture on the front page runs in a worker of our own |

**No RPC address is needed.** The pages never ask the chain: the server does, and a wallet extension sends through its own connection.

## 2. What this stage does and does not do

- It blocks nothing and protects nobody yet. A misfit appears in the browser's console; there is no place that collects reports.
- An inline script without the page's nonce is reported since 2027-01-01. Scripts of our own origin need no nonce, so the file route must go on never sending something a browser runs as a script.
- `X-Frame-Options: DENY` stays the protection against framing.

## 3. Before it is enforced

1. **Nonce for scripts.** Done, section 4.
2. **Name the R2 address.** Any R2 account fits the pattern, so injected code could send data to another one. Use the exact origin of `STORAGE_ENDPOINT`. It contains the account id of Cloudflare, which is no credential but would then be readable by every visitor. **Open: the owner decides, section 5.**
3. **Try with real services on the live site**, with the console open, while it is only reported: Circle's window (code, creation, confirmation), a file above 4.5 MB to R2, Google sign-in, the supplier's and the resolver's page with a wallet extension. The automated test covers none of these four.
4. **Safari and Firefox**, on a phone too. Only Chrome is tested.
5. Decide whether reports are collected, and where. A public address that takes them needs a rate limit, and reports can contain page addresses.
6. Then send `Content-Security-Policy` instead, and keep the report-only header for the next, stricter version. `e2e/csp.spec.ts` has to stay green.

## 4. The nonce (2027-01-01)

- `proxy.ts` makes 128 random bits for each page and puts them into the policy of the answer and of the request. Next reads them there and marks its own scripts; `app/layout.tsx` hands them to `early-press.tsx`. A nonce or policy sent by the visitor is overwritten.
- The proxy does nothing else. Permissions stay where the data is read.
- It is skipped for the API, files, and data for a page that is already open (requests with the header `rsc`). Those data answers now carry no policy: they are no page and a browser runs nothing in them.
- **Known gap:** an address that does not exist below `/api/`, `/_next/` or `/images/` shows the "not found" page without a nonce. Its scripts are reported now and would be blocked later; the text and the links work without them.
- **Known gap:** Next's own last-resort error page (`/_global-error`, shown when even the layout fails) is made at build time, before any nonce exists. It was static before and still is.

## 5. Address of R2, open

| Choice | For | Against |
|---|---|---|
| A. Keep `*.r2.cloudflarestorage.com` | nothing to do, account id not shown | injected code could send data to anybody's R2 account |
| B. Exact address on every page | closes that way | every visitor can read the account id |
| C. Exact address in the workspace (`/app`) only, none on public pages | closes that way; public pages allow no R2 at all | signed-in people can read the account id. Whoever uploads a file above 4.5 MB sees it already: it is in the signed upload address |

An address of our own does not help: R2 accepts signed uploads only at its own address. Until the owner decides, A stays.
