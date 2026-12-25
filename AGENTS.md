# AGENTS.md — rules for coding agents in this repo

Source of truth: `StockAI_MVP_Technical_Specification.md`, as changed by `docs/decisions/` (ADR-005: currencies, languages, regions). Build in milestone order (M0 → M7).
Finish and test each milestone before starting the next. Do not add features outside the spec without approval.

## Hard rules

- Arc **Testnet only** (chain 5042002, hard-coded). Never add a mainnet toggle.
- Never fake transaction hashes, explorer links, test results, benchmarks, pilot users or revenue.
- Every contract deploy or transaction submit needs explicit approval from the owner first.
- Never commit `.env`, private keys, the Circle entity secret or recovery file, invoices or test credentials.
  Never ask for credentials in chat or put them in an LLM prompt.
- Label mock and synthetic data clearly (`isSynthetic`, "DEMO" badges). A mock adapter never produces a tx hash.
- No arbitrary `execute`/wallet-call endpoints. Payments go through the restricted adapter only (M5).
- OCR/LLM output is a draft that a person confirms. Inventory and forecast logic stays deterministic.

## Server patterns (apps/web/lib/server)

- Route handlers use `apiRoute()` (`http/route.ts`): request id, CSRF check, JSON envelope, error mapping.
- Writes go through `withIdempotency()`; the client sends one UUID `Idempotency-Key` per intent.
- Store-scoped work starts with `requireStoreAccess(actor, storeId, permission)` and passes the
  returned `StoreAccess` to services. Never trust a `storeId` from the body.
- Every query on store data filters by `storeId`. Cross-tenant reads return 404.
- Every state change writes an audit event in the same transaction (`recordAudit`).
- Money: `bigint` / decimal strings only. USDC uses 6 decimals, native gas 18; never mix them.
- An amount is minor units plus its own currency (ADR-005). Never convert an original amount in place, never add two
  currencies. `*_vnd` columns hold minor units of the currency column in the same row. Exchange rates are for display only.
- Screen and message texts live in `apps/web/lib/i18n/messages/{en,vi}.json`, always in both languages.
- Optimistic concurrency: `version` column + `If-Match`.

## Checks after every change

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e
```

Record actual pass/fail/skip counts in `docs/evidence/M<n>.md`, with the date, the commit, and known limitations.

## Tooling notes

- Run `pnpm` directly (pinned 10.34.10). Do not wrap it in `corepack`.
- Tests reset their own databases; the names must contain `test` / `e2e`. Never point them at `stockai_dev`.
- Prisma 7 client is generated into `packages/db/src/generated` (ignored by Git) on install.
