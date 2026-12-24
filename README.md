# StockAI

AI procurement assistant for small Vietnamese stores. Two separate modes:

- **Cửa hàng (VND)**: Web2 workflow for real pilot stores. No wallet needed.
- **Arc Testnet demo**: test USDC on Arc Testnet (chain 5042002) only. No mainnet, no real funds.

Specification: `StockAI_MVP_Technical_Specification.md`. Built milestone by milestone (M0–M7).
Current status and actual test results: [`docs/evidence/`](docs/evidence/).

## Stack

| Part | Choice |
|---|---|
| Web + API | Next.js 16 (App Router, route handlers), React 19, Tailwind 4 |
| Auth | Auth.js v5 (email magic link, optional Google), database sessions |
| DB | PostgreSQL 16 + Prisma 7 (driver adapter `@prisma/adapter-pg`) |
| Validation | Zod 4 |
| Tests | Vitest (unit + integration on a real Postgres), Playwright (E2E) |

```
apps/web            Next.js app: landing page, /app workspace, /api/v1
packages/shared     money units (VND, USDC-6, native-18), error codes, API schemas
packages/domain     roles and permission matrix
packages/db         Prisma schema, migrations, synthetic seed
```

## Requirements

Node 22+, pnpm 10.34.10 (`packageManager` field), PostgreSQL 16. Redis and MinIO come later (from M1).
If you have Docker: `docker compose up -d` starts Postgres, Redis and MinIO on localhost.

## Setup

```bash
cp .env.example .env          # fill DATABASE_URL, TEST_DATABASE_URL, E2E_DATABASE_URL, AUTH_SECRET
openssl rand -base64 32       # use as AUTH_SECRET
createdb stockai_dev && createdb stockai_test && createdb stockai_e2e
pnpm install
pnpm db:migrate
pnpm db:seed                  # synthetic demo data (APP_ENV=local only)
pnpm dev                      # http://localhost:3000
```

`.env` must never be committed. It is ignored by Git.

### Signing in locally

There is no email service in local development. After you enter an email on `/login`, the
"check your email" page shows the sign-in link for that browser only. The link is also printed
in the server log. Outside `APP_ENV=local`, email sign-in fails closed until an email service is configured.

Seeded synthetic accounts (all data marked synthetic): `demo.owner@stockai.local`,
`demo.manager@stockai.local`, `demo.staff@stockai.local`, `arc.owner@stockai.local`.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Run or build the web app |
| `pnpm db:migrate` | Apply migrations (`prisma migrate deploy`) |
| `pnpm db:migrate:dev` | Create a new migration in development |
| `pnpm db:seed` | Upsert synthetic demo data (idempotent) |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm test` | Unit + integration tests. Resets the database in `TEST_DATABASE_URL` (name must contain `test`) |
| `pnpm test:e2e` | Playwright on a dev server at port 3100, using `E2E_DATABASE_URL` (name must contain `e2e`) |

## API conventions (`/api/v1`)

- Success: `{ "data": …, "meta": { "requestId" } }`. Error: `{ "error": { "code", "message", "details", "requestId" } }`.
- Every write needs an `Idempotency-Key` (UUID) header and a same-origin request. A repeated key with the same body replays the first response.
- Updates use `If-Match: <version>`; a stale version returns `409 VERSION_CONFLICT`.
- Store access comes from database membership. A store you are not a member of returns `404`; a missing permission returns `403`.
- Money is sent as strings (`priceVnd: "10000"`), never floats.

## Security notes

- Chain ID 5042002 is hard-coded and validated. There is no mainnet setting.
- Private keys, the Circle entity secret, invoices and credentials never go into Git, logs or chat.
- Audit events are append-only, enforced by database triggers.
- CI runs gitleaks secret scanning on every push.
