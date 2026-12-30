# StockAI

AI procurement assistant for small stores: it reads invoices, keeps stock, forecasts demand, proposes what to order, and
pays suppliers through an escrow vault that the owner controls. English and Vietnamese. One currency: USDC.

**Payments run on Arc Testnet (chain 5042002) with test USDC only.** There is no mainnet setting and no real money.

From invoice to payment: a photo or PDF becomes a draft → a person confirms it into stock → daily sales → forecast →
draft order at the best quote, inside the budget → the owner approves → the supplier answers through a link, without an
account → the owner authorizes the payment from a wallet opened with a code by email → the payment worker locks the money in the vault → the goods are
counted in → the owner releases the payment, or an independent resolver divides it after a dispute.

| Part | Status |
|---|---|
| Stock, invoices, forecast, suppliers, orders, finance (M0 to M3.2) | On the public site: https://stockai.fun |
| USDC only, budget, quote reading, order proposals, vault, escrow, payment worker (M4, M5, M6) | On the public site since 2026-12-27, for new stores, with test USDC only. [User guide](docs/huong-dan-su-dung.md) (Vietnamese) · [final report](docs/evidence/MVP-FINAL.md) |
| Contract and first real transactions on Arc Testnet | One order paid, one divided after a dispute, from the owner's computer. Some bad cases still to try |
| Pilot with stores, independent audit | Not done |

Specification: `StockAI_MVP_Technical_Specification.md` (internal, not in this repository), as changed by the
[decisions](docs/decisions/). Every requirement and its status: [P0 traceability](docs/evidence/P0-traceability.md).
[Known limitations](docs/known-limitations.md) · [threat model](docs/security/M4-threat-model.md) · [deployment guide](docs/deployment.md) · [backlog](docs/backlog.md)

## Stack

| Part | Choice |
|---|---|
| Web + API | Next.js 16 (App Router, route handlers), React 19, Tailwind 4 |
| Auth | Auth.js v5 (six-digit code by email, or Google), database sessions |
| DB | PostgreSQL 16 + Prisma 7 (driver adapter `@prisma/adapter-pg`) |
| Validation | Zod 4 |
| Invoice reading (M1) | Tesseract.js 7 + Vietnamese model (offline, free), unpdf for PDF text, sharp for image checks |
| Background jobs | `apps/worker`, `apps/payment-worker`: Postgres outbox (`outbox_jobs`, `FOR UPDATE SKIP LOCKED`) |
| Contracts | Solidity 0.8.30, Foundry, OpenZeppelin 5.7: `MerchantVaultFactory`, `MerchantVault` |
| Wallets | Owner: Circle User-Controlled Wallet (code by email). Executor: Circle Developer-Controlled Wallet. Supplier: any browser wallet |
| Chain access | viem over HTTPS. The app believes the chain, never a transaction hash or an API answer |
| Hosting | Vercel (web, API), Neon (database), Cloudflare R2 (documents), Railway (two workers). Guide: [`docs/deployment.md`](docs/deployment.md) |
| Tests | Vitest (unit + integration on a real Postgres), Playwright (E2E), Foundry (unit, fuzz, invariant) |

```
apps/web            Next.js app: landing page, /app workspace, /api/v1
apps/worker         worker: reads uploaded invoices into drafts and computes forecasts, compares stock with the ledger once a day (never changes stock)
apps/payment-worker funds the orders an owner authorized, reads the chain, compares it with the database. Holds the executor's credentials and nothing else
contracts           the vault and its factory, with tests and the deployment script
packages/chain      the vault's ABI, allowed calls, order terms, and the check of every payment against the chain
packages/shared     currencies and money units, countries and time zones, error codes, API schemas
packages/domain     roles and permission matrix, CSV parsing, invoice text parsing, product matching
packages/documents  file checks, private document storage (local disk or R2), OCR providers, job runner
packages/db         Prisma schema, migrations, database roles, backup and migration scripts
```

## Requirements

Node 22.18+, pnpm 10.34.10 (`packageManager` field), PostgreSQL 16. No OCR API key is needed: invoices are read
on your machine by Tesseract. In development, documents are stored on the local disk (`.data/documents`, ignored by
Git). Staging and production use Cloudflare R2 (`STORAGE_DRIVER=r2`).
If you have Docker: `docker compose up -d postgres` starts the database. Redis and MinIO in that file are not used. For the contracts and the payment tests: [Foundry](https://getfoundry.sh) 1.8.4.

## Setup

```bash
cp .env.example .env          # fill DATABASE_URL, TEST_DATABASE_URL, E2E_DATABASE_URL, AUTH_SECRET
openssl rand -base64 32       # use as AUTH_SECRET
createdb stockai_dev && createdb stockai_test && createdb stockai_e2e
pnpm install
pnpm db:migrate
pnpm db:seed                  # "USDC Demo Store", synthetic, for a database on this computer only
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
| Email | A six-digit code, no password. Locally the code is shown on the page where it is typed. |
| Google | Shown always; works only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set in `.env`. Authorized redirect URI: `<APP_URL>/api/auth/callback/google`. |

### Signing in locally

There is no email service in local development. After you enter an email on `/login`, the
next page shows the code for that browser only. The code is also printed in the server log. Outside `APP_ENV=local`, email sign-in is off, and the login page says so, until
`EMAIL_PROVIDER` is `gmail` or `resend`. With a provider set the code is emailed, locally too, and never shown on the page.

### Demo data

`pnpm db:seed` makes one **SYNTHETIC** store through the same services as the app: 20 products, 45 days of sales, three
suppliers with quotes, orders in four states, a part delivery, a dispute, a budget that is too small for the whole plan, and
products that are sold out, overstocked, never sold or new. Accounts: `demo.owner@stockai.local`,
`demo.manager@stockai.local`, `demo.staff@stockai.local`. It never runs against a remote database and stores no transaction.

### The vault, on your computer

The whole purchase and payment, with the real contracts on a local chain and simulated wallet services. No network, no money:

```bash
(cd contracts && forge build)
pnpm test:e2e:arc
```

Against the real Arc Testnet but read-only, with Arc's own USDC: `cd contracts && forge build simulation && node scripts/simulate-arc.mjs`.
Real transactions: [deployment guide, section 5](docs/deployment.md#5-arc-testnet-payments).

### Who can move money

| Who | Can | Cannot |
|---|---|---|
| Owner (email wallet) | Create the vault, deposit, withdraw free money, set limits, allow suppliers, authorize an order, release, dispute, freeze | Raise a limit above the ceiling of the contract; take back money locked for an order alone |
| Payment worker (Circle wallet) | Lock the exact amount of an order the owner authorized | Choose the supplier, the amount or the terms; withdraw |
| Supplier (own wallet) | Confirm, decline, mark as shipped, agree to a cancellation or a settlement | Take money before the owner releases it |
| Resolver (somebody independent) | Divide the money of one disputed order | Touch anything else |
| Assistant, OCR and forecast | Propose | Sign, order, pay. They hold no wallet credential |

The owner's wallet belongs to the email of the account: the same email opens it on any device, and whoever reads that mailbox
can open it too ([ADR-009](docs/decisions/ADR-009-email-code-sign-in-and-wallet.md)).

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
| `pnpm db:seed` | Synthetic demo store, local database only. Does nothing when it exists (`pnpm db:seed --new` makes another) |
| `pnpm --filter @stockai/forecast test` | Forecast engine unit tests (pure functions, no database) |
| `pnpm --filter @stockai/forecast benchmark -- --write` | Synthetic-data benchmark; writes `docs/evidence/M2-benchmark.json`. Not an accuracy claim |
| `pnpm --filter @stockai/worker reliability -- --write` | Real worker processes on `stockai_reliability_test`: two workers, kill -9 and takeover, data change during a run, simultaneous requests. Writes `docs/evidence/M2-reliability.json` |
| `pnpm --filter @stockai/worker perf -- --write` | Synthetic performance on `stockai_perf_test` (100 to 10,000 products, one vs two workers, API latency on a production build). Needs `pnpm build` first. Writes `docs/evidence/M2-performance.json` |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm test` | Unit + integration tests. Resets the database in `TEST_DATABASE_URL` (name must contain `test`) |
| `pnpm test:e2e` | Playwright on a dev server at port 3100 plus a real worker (health on 3101), using `E2E_DATABASE_URL` (name must contain `e2e`) |
| `pnpm test:e2e:arc` | The purchase and payment in a browser: golden flow, refusal and refund, dispute and split. Local chain, simulated wallet services |
| `cd contracts && forge test` | Contract tests. `FOUNDRY_PROFILE=gate` runs the longer fuzz and invariant tests |
| `node contracts/scripts/simulate-arc.mjs` | The vault with Arc's own USDC, one read-only call. After `forge build simulation` |
| `bash contracts/scripts/deploy-testnet.sh` | Simulates the deployment; `--broadcast` sends it, after the word `deploy` |
| `pnpm --filter @stockai/payment-worker setup:executor` | Creates the executor's wallet at Circle, once. Sends no transaction |
| `packages/db/scripts/setup-payments.sh` | Creates the database role of the payment worker |
| `pnpm proof <vault>` | Writes `docs/evidence/arc-proof.json` from what is on Arc Testnet |

## Revenue, inventory value and gross profit

Page: `/app/finance` (owner and manager). Revenue comes from recorded sales only, at the price stored with each sale. Stock is valued at moving weighted average purchase cost, never at the selling price. A missing price or cost is shown as missing, not as 0, and gross profit appears only when both are known. Formulas and limits: [docs/evidence/M3.2-hardening.md](docs/evidence/M3.2-hardening.md).

## Forecasting (M2)

Pages: `/app/forecast` (overview), `/app/forecast/recommendations` (what to order), `/app/forecast/risk` (stockout, dead and overstock), `/app/forecast/[productId]` (history, forecast, stock path, backtest, explanation, lead time and MOQ settings).

- The worker computes a run; the web app only queues it. Runs are scheduled once a day per store and again after new sales, counts or stock movements (cooldown 10 minutes). Changing a product setting that feeds the forecast (estimated daily sales, safety stock, lead time, MOQ, review days, pack size, active) queues a refresh in the same transaction; several changes while one run is still queued become one run. A user can also press "Tính lại dự báo" (rate limit 12 per hour per store).
- Worker environment: `FORECAST_JOB_STALE_MS` (default 600000) is how long a claimed job may stay silent before another worker takes it over. `FORECAST_SCHEDULER=off` turns off automatic runs (the harnesses use it).
- No paid AI API and no LLM is used for forecasts. Calculations are deterministic and the method and parameters are saved with each run (`algorithmVersion`, now `m2.2.0`).
- Missing days are not zero sales. Receipts are never sales. Sales history, CSV and the inventory ledger are not counted twice.
- Without enough recorded sales, the forecast may use sales inferred from two stock counts. They are marked as inferred, always have low confidence, and never become a sale, revenue or a stock movement.
- Design and limits: [docs/evidence/M2.md](docs/evidence/M2.md). Algorithm decision: [docs/decisions/ADR-002-postgres-job-queue.md](docs/decisions/ADR-002-postgres-job-queue.md).

## Currency and languages

- Everything new is in USDC, 6 decimals ([ADR-008](docs/decisions/ADR-008-usdc-only.md)). Amounts recorded earlier in another currency stay exactly as they were, are labelled as older records, and are never converted or added to USDC.
- Language, country, time zone and units are set per store under Settings. English is the default.
- **Add a language:** a new file in `apps/web/lib/i18n/messages/`, its code in `UI_LANGUAGES`, and its import in `lib/i18n/texts.ts` and `lib/i18n/client.tsx`. A test lists missing keys.
- Screen text is never written in a component: use `t("namespace.key")`, and `fmt` for dates, numbers and money.

## API conventions (`/api/v1`)

- Success: `{ "data": …, "meta": { "requestId" } }`. Error: `{ "error": { "code", "message", "details", "requestId" } }`.
- Every write needs an `Idempotency-Key` (UUID) header and a same-origin request. A repeated key with the same body replays the first response.
- Updates use `If-Match: <version>`; a stale version returns `409 VERSION_CONFLICT`.
- Store access comes from database membership. A store you are not a member of returns `404`; a missing permission returns `403`.
- Money is sent as strings in minor units with its currency (`priceMinor: "1250000", priceCurrency: "USDC"` is 1.25 USDC), never floats.

## Security notes

- Chain ID 5042002 is hard-coded and validated. There is no mainnet setting.
- The owner confirms in Circle's window, opened with a code by email; the server never sees the code or a key. What was signed is checked against the chain, event by event, before the app calls it paid.
- Private keys, the Circle entity secret, invoices and credentials never go into Git, logs or chat.
- Audit events are append-only, enforced by database triggers.
- Invoices are private: no public URL. The file is served only through
  `/api/v1/stores/:storeId/documents/:id/file` to store members (`no-store`, `nosniff`, sandboxed CSP).
- OCR output is untrusted text and only ever becomes a draft. Stock changes only when an owner or manager
  confirms the draft; one invoice can be confirmed once (file hash + supplier/number checks).
- CI runs gitleaks secret scanning on every push.
