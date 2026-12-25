# StockAI

AI procurement assistant for small stores. USDC-first, in English and Vietnamese, with prices kept in their original
currency (USDC, USD, EUR, SGD, THB, JPY, VND). Two separate modes:

- **Store**: Web2 workflow for real pilot stores, in any supported currency. No wallet needed.
- **Arc Testnet demo**: test USDC on Arc Testnet (chain 5042002) only. No mainnet, no real funds.

Specification: `StockAI_MVP_Technical_Specification.md` (internal, not in this repository), as changed by the
[decisions](docs/decisions/). Built milestone by milestone (M0–M7).

| Milestone | Status |
|---|---|
| M0 to M3.2 | Built and live, **but not complete**: required (P0) parts of the specification are missing, see [the backlog](docs/backlog.md#missing-p0-parts) |
| M4 to M7 | Not started. No contract exists |

Test results: [`docs/evidence/`](docs/evidence/). Known limits and open maintenance: [`docs/backlog.md`](docs/backlog.md).

## Stack

| Part | Choice |
|---|---|
| Web + API | Next.js 16 (App Router, route handlers), React 19, Tailwind 4 |
| Auth | Auth.js v5 (email magic link, optional Google), database sessions |
| DB | PostgreSQL 16 + Prisma 7 (driver adapter `@prisma/adapter-pg`) |
| Validation | Zod 4 |
| Invoice reading (M1) | Tesseract.js 7 + Vietnamese model (offline, free), unpdf for PDF text, sharp for image checks |
| Background jobs | `apps/worker`: Postgres outbox (`outbox_jobs`, `FOR UPDATE SKIP LOCKED`) |
| Hosting | Vercel (web, API), Neon (database), Cloudflare R2 (documents), Railway (worker). Guide: [`docs/deployment.md`](docs/deployment.md) |
| Tests | Vitest (unit + integration on a real Postgres), Playwright (E2E) |

```
apps/web            Next.js app: landing page, /app workspace, /api/v1
apps/worker         worker: reads uploaded invoices into drafts and computes forecasts (never touches stock)
packages/shared     currencies and money units, countries and time zones, error codes, API schemas
packages/domain     roles and permission matrix, CSV parsing, invoice text parsing, product matching
packages/documents  file checks, private document storage (local disk or R2), OCR providers, job runner
packages/db         Prisma schema, migrations, synthetic seed
```

## Requirements

Node 22+, pnpm 10.34.10 (`packageManager` field), PostgreSQL 16. No OCR API key is needed: invoices are read
on your machine by Tesseract. In development, documents are stored on the local disk (`.data/documents`, ignored by
Git). Staging and production use Cloudflare R2 (`STORAGE_DRIVER=r2`).
If you have Docker: `docker compose up -d postgres` starts the database. Redis and MinIO in that file are not used.

## Setup

```bash
cp .env.example .env          # fill DATABASE_URL, TEST_DATABASE_URL, E2E_DATABASE_URL, AUTH_SECRET
openssl rand -base64 32       # use as AUTH_SECRET
createdb stockai_dev && createdb stockai_test && createdb stockai_e2e
pnpm install
pnpm db:migrate
pnpm db:seed                  # synthetic demo data (APP_ENV=local only)
pnpm dev                      # web on http://localhost:3000 + OCR worker
```

`pnpm dev` runs the web app and the worker together. `pnpm dev:web` runs only the web app (uploaded
invoices then stay "Đang chờ đọc" until a worker runs: `pnpm worker`).

Optional variables (see `.env.example`): `STORAGE_LOCAL_DIR` (absolute folder for documents; the web app and
the worker must use the same one), `WORKER_POLL_MS`, `WORKER_HEALTH_PORT`, `IMPORT_MAX_BYTES`, `IMPORT_MAX_ROWS`.

`.env` must never be committed. It is ignored by Git.

### Sign-in methods

| Method | How it works |
|---|---|
| Email | Magic link, no password. Locally the link is shown on the "check your email" page. |
| Google | Shown always; works only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set in `.env`. Authorized redirect URI: `<APP_URL>/api/auth/callback/google`. |
| Passkey | Add one in Settings → Security while signed in, then use "Đăng nhập bằng passkey". Signed-out visitors can only *use* a passkey, never register one: that blocks account pre-hijacking with someone else's email. |

### Signing in locally

There is no email service in local development. After you enter an email on `/login`, the
"check your email" page shows the sign-in link for that browser only. The link is also printed
in the server log. Outside `APP_ENV=local`, email sign-in is off, and the login page says so, until
`EMAIL_PROVIDER=resend` is configured.

Seeded synthetic accounts (all data marked synthetic): `demo.owner@stockai.local`,
`demo.manager@stockai.local`, `demo.staff@stockai.local`, `arc.owner@stockai.local`.


### Owner wallet (Arc Testnet stores only)

The owner of an Arc Testnet demo store can create a **Circle Modular Wallet** (an MSCA smart account
owned by a passkey) under Ngân sách. There is no PIN. Creating it sends no transaction: the address is
counterfactual. The server does not trust the address the browser sends. It checks a fresh WebAuthn
signature from the passkey (origin and rpId from `APP_URL`) and recomputes the address from the
passkey public key. VND stores never see a wallet prompt.

Server `.env` (never commit, never paste in chat):

- `ENABLE_ARC_TESTNET=true`
- `CIRCLE_CLIENT_KEY`: Circle Console → Keys → Create a key → **Client Key**, with the web domain
  set to this app's host (e.g. `localhost`).
- Set the passkey domain under Console → Wallets → Modular Wallets → Passkey to the same host.
- `ARC_RPC_URL` (optional): a read-only Arc Testnet RPC for balances. The server checks that it
  reports chain 5042002.

`CIRCLE_API_KEY` is not used by the owner wallet. It is for the M5 executor wallet.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Run (web + worker) or build the web app |
| `pnpm worker` | Run only the worker (`pnpm --filter @stockai/worker once` drains the queue and exits) |
| `pnpm --filter @stockai/worker build`, then `start:prod` | The production worker: one bundled file, plain Node |
| `pnpm --filter @stockai/worker resilience` | Worker failure drills on `stockai_resilience_test`: kill -9, SIGTERM, database and storage outage. Needs the worker build |
| `pnpm --filter @stockai/worker bench:ocr`, `bench:db` | OCR cost on this machine; database latency for the URL in `BENCH_DATABASE_URL` |
| `pnpm --filter @stockai/worker storage:migrate` | Copy local documents to R2 with checksum checks (dry run unless `--apply`) |
| `packages/db/scripts/neon-branch-check.sh` | Rehearse new migrations on a Neon branch: old and new app versions, rollback, checksums. Refuses production |
| `packages/db/scripts/migrate-neon.sh` | Apply new migrations to a Neon branch, or to production with `--production` after a passed rehearsal. Changes no password |
| `packages/db/scripts/check-production.sh` | Read-only check of production: migrations, permissions, worker, stock against ledger. Uses a temporary read-only role, never the owner's password. Repairs nothing |
| `packages/db/scripts/backup.sh`, `restore.sh`, `drill.sh` | Database backup, restore into an empty database, and a drill on test databases |
| `pnpm db:migrate` | Apply migrations (`prisma migrate deploy`) |
| `pnpm db:migrate:dev` | Create a new migration in development |
| `pnpm db:seed` | Upsert synthetic demo data (idempotent) |
| `pnpm --filter @stockai/forecast test` | Forecast engine unit tests (pure functions, no database) |
| `pnpm --filter @stockai/forecast benchmark -- --write` | Synthetic-data benchmark; writes `docs/evidence/M2-benchmark.json`. Not an accuracy claim |
| `pnpm --filter @stockai/worker reliability -- --write` | Real worker processes on `stockai_reliability_test`: two workers, kill -9 and takeover, data change during a run, simultaneous requests. Writes `docs/evidence/M2-reliability.json` |
| `pnpm --filter @stockai/worker perf -- --write` | Synthetic performance on `stockai_perf_test` (100 to 10,000 products, one vs two workers, API latency on a production build). Needs `pnpm build` first. Writes `docs/evidence/M2-performance.json` |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm test` | Unit + integration tests. Resets the database in `TEST_DATABASE_URL` (name must contain `test`) |
| `pnpm test:e2e` | Playwright on a dev server at port 3100 plus a real worker (health on 3101), using `E2E_DATABASE_URL` (name must contain `e2e`) |

## Revenue, inventory value and gross profit

Page: `/app/finance` (owner and manager). Revenue comes from recorded sales only, at the price stored with each sale. Stock is valued at moving weighted average purchase cost, never at the selling price. A missing price or cost is shown as missing, not as 0, and gross profit appears only when both are known. Formulas and limits: [docs/evidence/M3.2-hardening.md](docs/evidence/M3.2-hardening.md).

## Forecasting (M2)

Pages: `/app/forecast` (overview), `/app/forecast/recommendations` (what to order), `/app/forecast/risk` (stockout, dead and overstock), `/app/forecast/[productId]` (history, forecast, stock path, backtest, explanation, lead time and MOQ settings).

- The worker computes a run; the web app only queues it. Runs are scheduled once a day per store and again after new sales, counts or stock movements (cooldown 10 minutes). Changing a product setting that feeds the forecast (estimated daily sales, safety stock, lead time, MOQ, review days, pack size, active) queues a refresh in the same transaction; several changes while one run is still queued become one run. A user can also press "Tính lại dự báo" (rate limit 12 per hour per store).
- Worker environment: `FORECAST_JOB_STALE_MS` (default 600000) is how long a claimed job may stay silent before another worker takes it over. `FORECAST_SCHEDULER=off` turns off automatic runs (the harnesses use it).
- No paid AI API and no LLM is used for forecasts. Calculations are deterministic and the method and parameters are saved with each run (`algorithmVersion` `m2.0.0`).
- Missing days are not zero sales. Receipts are never sales. Sales history, CSV and the inventory ledger are not counted twice.
- Design and limits: [docs/evidence/M2.md](docs/evidence/M2.md). Algorithm decision: [docs/decisions/ADR-002-postgres-job-queue.md](docs/decisions/ADR-002-postgres-job-queue.md).

## Currencies, exchange rates and languages

Design and reasons: [ADR-005](docs/decisions/ADR-005-global-currency-and-language.md).

- New stores default to USDC and English. Country, language, currency, time zone and units are set per store under Settings. Existing VND stores are unchanged.
- An amount always stays in its original currency. A converted amount is an estimate, marked "≈" with its date and source. Only an order quoted in USDC has a settlement amount. Nothing is paid yet.
- `FX_PROVIDER`: empty = Frankfurter, then ExchangeRate-API (no key needed); `mock` = fixed DEMO rates; `off` = no estimates.
- **Add a currency:** one entry in `packages/shared/src/currency.ts`. **Add a country's defaults:** one line in `packages/shared/src/region.ts`.
- **Add a language:** a new file in `apps/web/lib/i18n/messages/`, its code in `UI_LANGUAGES`, and its import in `lib/i18n/core.ts`. A test lists missing keys.
- Screen text is never written in a component: use `t("namespace.key")`, and `fmt` for dates, numbers and money.

## API conventions (`/api/v1`)

- Success: `{ "data": …, "meta": { "requestId" } }`. Error: `{ "error": { "code", "message", "details", "requestId" } }`.
- Every write needs an `Idempotency-Key` (UUID) header and a same-origin request. A repeated key with the same body replays the first response.
- Updates use `If-Match: <version>`; a stale version returns `409 VERSION_CONFLICT`.
- Store access comes from database membership. A store you are not a member of returns `404`; a missing permission returns `403`.
- Money is sent as strings in minor units with its currency (`priceMinor: "1250000", priceCurrency: "USDC"` is 1.25 USDC), never floats. The older `priceVnd: "10000"` still works and always means VND.

## Security notes

- Chain ID 5042002 is hard-coded and validated. There is no mainnet setting.
- Private keys, the Circle entity secret, invoices and credentials never go into Git, logs or chat.
- Audit events are append-only, enforced by database triggers.
- Invoices are private: no public URL. The file is served only through
  `/api/v1/stores/:storeId/documents/:id/file` to store members (`no-store`, `nosniff`, sandboxed CSP).
- OCR output is untrusted text and only ever becomes a draft. Stock changes only when an owner or manager
  confirms the draft; one invoice can be confirmed once (file hash + supplier/number checks).
- CI runs gitleaks secret scanning on every push.
