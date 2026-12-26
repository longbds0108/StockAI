# P0 traceability matrix

Date: 2026-12-25. Code: branch `feat/p0-completion`, on top of `a15fb77`. Results of the test runs: [MVP-FINAL.md](MVP-FINAL.md).

| Status | Meaning |
|---|---|
| TESTED | Built, and an automated test of this behaviour passed on this computer |
| TESTED, LOCAL CHAIN | The same, with the real contracts on a chain on this computer and simulated Circle services. **Not** a proof for Arc Testnet |
| PARTIAL | One part is built; the missing part is named |
| MISSING | Not built |
| NOT VERIFIED | Built or prepared, but it can only be checked outside this computer |

Nothing here has been checked on production yet (rows X-01 to X-05). Paths are shortened: `services/` is `apps/web/lib/server/services/`, `test/` is `apps/web/test/`, `e2e/` is `apps/web/e2e/`. API paths follow `/api/v1/stores/:id/`.

## P0-01 Onboarding, tenants, roles

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 01-01 | 0.1, 10 | Sign in, create a store, add products | `services/stores.ts`, `products.ts` | `/login`, `/onboarding`, `/app/products` | `e2e/m0`, `test/products` | TESTED | |
| 01-02 | 3, 11 | A store never sees another store | `permissions/access.ts` | all | `test/tenancy`, `test/http`, `test/chain` | TESTED | |
| 01-03 | 0.2, 7 | Roles; staff never approve or spend | `packages/domain/src/permissions.ts` | all | `test/rbac`, `test/payments`, `test/chain` | TESTED | |
| 01-04 | ADR-008 | Every new store counts in USDC, English first; country, language and time zone can be chosen | `packages/shared/src/api.ts`, `CreateStoreForm.tsx` | `POST /stores`, `/onboarding` | `test/global`, `e2e/p0-completion`, `e2e/global` | TESTED | |
| 01-05 | 7 | A decision about money needs a sign-in of the last 12 hours | `auth/actor.ts` | `orders/:id/approve`, `treasury/prepare` | `test/recent-sign-in` | TESTED | |

## P0-02 Inventory ledger

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 02-01 | 3.1.1, 3.1.2 | Append-only ledger, never negative, one transaction, idempotent | `services/inventory.ts`, database triggers | `inventory/movements` | `test/inventory`, `e2e/m1-inventory` | TESTED | |
| 02-02 | 3.1.4 | A count needs the current version; an old one is refused | `services/inventory.ts` | `inventory/counts` | `test/inventory` | TESTED | |
| 02-03 | 3.1.2 | Corrections by a new line, refused after a count | `services/inventory.ts` | `movements/:id/correct` | `test/count-correction` | TESTED | |
| 02-04 | 3.1.3 | Sales inferred from counts, never a second sale line | `packages/forecast/src/infer.ts` | `/app/forecast/:productId` | `infer.test.ts`, `test/inferred-sales`, `e2e/p0-completion` | TESTED | |
| 02-05 | 3.1.5 | Scheduled comparison of stock and ledger, alert, no repair | `packages/db/src/reconcile.ts`, `apps/worker` | dashboard, `/app/inventory` | `test/reconcile`, `e2e/p0-completion` | TESTED | |
| 02-06 | 3.1.5 | Lots and expiry | none | none | none | MISSING | P1 in the specification |

## P0-03 Data collection

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 03-01 | 4 | CSV of products and sales: preview, errors, duplicates | `services/imports.ts` | `imports` | `test/imports` | TESTED | |
| 03-02 | 4 | Barcode by camera, or typed | `BarcodeScanButton.tsx` | `/app/inventory` | `e2e/m1-inventory` (typed) | PARTIAL | The camera of a real phone: NOT VERIFIED |
| 03-03 | 4 | Invoice photo or PDF gives a draft that a person confirms | `services/documents.ts`, `packages/documents` | `documents` | `test/documents`, `e2e/m1-documents` | TESTED | |
| 03-04 | 4 | Daily sales without a POS | `services/sales.ts` | `sales/daily`, `/app/sales` | `test/sales` | TESTED | |

## P0-04 Forecast

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 04-01 | 5.1 | Cold start, reorder point, target, packs, minimum order | `packages/forecast/src/analyze.ts`, `replenish.ts` | `/app/forecast` | `engine.test.ts`, `test/forecast` | TESTED | |
| 04-02 | 5.1 | Minimum and maximum stock set by the owner | `replenish.ts` | `/app/products` | `engine.test.ts`, `test/mvp-procurement` | TESTED | |
| 04-03 | 5.2 | Baselines, rolling backtest, missing is not zero, stockouts left out | `backtest.ts`, `series.ts`, `select.ts` | `/app/forecast/:productId` | `engine.test.ts` | TESTED | |
| 04-04 | 5.3 | Quality score 30/25/25/20; the age at which a count is old can be set | `quality.ts` | same, Settings | `engine.test.ts`, `test/mvp-procurement` | TESTED | |
| 04-05 | 5.3 | Recalculated every night and after changes; old inputs never published | `job.ts`, `db.ts` | `forecast/runs` | `test/forecast-consistency`, `test/forecast-hardening` | TESTED | |
| 04-06 | 5.4, 10 | Purchasing budget: available, minus open orders, minus reserve | `services/budget.ts` | `budget`, `/app/finance` | `test/mvp-procurement` | TESTED | |

## P0-05 Suppliers

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 05-01 | 6.1 | Contacts, quotes with versions and expiry | `services/suppliers.ts`, `quotes.ts` | `suppliers`, `quotes` | `test/procurement` | TESTED | |
| 05-02 | 5.4 | Compare by total cost, delivery and reliability, with the parts shown | `procurement/score.ts` | `quotes/compare` | `test/global` | TESTED | |
| 05-03 | 6.1 | Draft quote from a message, a photo or a PDF | `services/quotes.ts`, `documents.ts` | `quotes/read` | `test/mvp-procurement`, `e2e/global` | TESTED | |
| 05-04 | 6.1 | Supplier link without an account: random, expiring, confirm, decline or ask for a change | `services/supplier-links.ts` | `/supplier` | `test/procurement`, `test/supplier-link-route`, `test/mvp-procurement`, `e2e/m3-procurement` | TESTED | |
| 05-05 | 6.1 | Copyable message for Zalo or SMS | `services/supplier-links.ts` | order page | `test/procurement-pure`, `test/global` | TESTED | |
| 05-06 | 8, 9 | The supplier proves the payout wallet with a signature | `services/supplier-wallet.ts` | `/supplier/wallet` | `test/chain`, `e2e/arc` | TESTED, LOCAL CHAIN | |

## P0-06 Procurement

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 06-01 | 6.2 | Draft, approval of exact content, supplier, receive, close | `procurement/state.ts`, `services/orders.ts` | `orders` | `test/procurement-pure`, `test/procurement`, `e2e/m3-procurement` | TESTED | |
| 06-02 | 6.2 | Short, excess and damaged delivery; no double receipt | `services/receipts.ts` | `orders/:id/receipts` | `test/procurement-hardening` | TESTED | |
| 06-03 | 6.2, 7 | Stores without a vault: the payment made elsewhere is written down, and never called verified | `services/payments.ts` | `record-payment`, `void-payment`, `credit-terms` | `test/payments`, `e2e/p0-completion` | TESTED | |
| 06-04 | 6.2 | Closing needs goods, and payment or valid credit terms | `services/orders.ts` | `orders/:id/close` | `test/payments`, `e2e/p0-completion` | TESTED | |
| 06-05 | 5.4 | Draft orders proposed from the forecast at the best quote; a person creates and approves them | `services/order-proposals.ts` | `/app/forecast/recommendations`, assistant | `test/order-proposals`, `e2e/arc` | TESTED | |

## P0-07 Treasury on Arc Testnet

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 07-01 | 9 | Owner's wallet, opened with a code by email (ADR-009) | `services/owner-wallet.ts`, `treasury.ts` | `/app/treasury` | `test/owner-wallet`, `test/chain`, `e2e/arc` | TESTED, LOCAL CHAIN | A real Circle wallet was used on Arc Testnet on 2026-12-26: [report, 4.2](MVP-FINAL.md#42-on-arc-testnet-2026-12-26) |
| 07-02 | 8 | Vault, escrow, limits, roles, all in the contract | `contracts/src` | `/app/treasury`, order page | `contracts/test` (unit, fuzz, invariant), `test/chain`, `e2e/arc` | TESTED, LOCAL CHAIN | Factory and one vault on Arc Testnet, with Arc's own USDC: [report, 4.2](MVP-FINAL.md#42-on-arc-testnet-2026-12-26) |
| 07-03 | 9 | Circle Developer-Controlled Wallet as executor, `fundOrder` only | `apps/payment-worker` | none | `payment-worker.test.ts`, `test/chain`, `e2e/arc` | TESTED, LOCAL CHAIN | The real executor locked two orders on Arc Testnet, each once |
| 07-04 | 8 | Refusal, refund, cancellation, dispute, resolver, freeze, withdrawal | `contracts/src`, `services/escrow.ts`, `resolver.ts`, `supplier-escrow.ts` | order page, `/supplier`, `/resolver` | `contracts/test`, `test/chain`, `e2e/arc/dispute` | TESTED, LOCAL CHAIN | Two limits of the supplier's and resolver's pages: [known limitations](../known-limitations.md) |

## P0-08 Monitoring

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 08-01 | 7 | Idempotency on every write | `http/route.ts` | all | `test/http`, `test/payments`, `test/chain` | TESTED | |
| 08-02 | 3 | Append-only activity log | `services/audit.ts` | `/app/audit` | `test/audit`, `test/boundaries` | TESTED | |
| 08-03 | 2 | Outbox and workers survive crashes and overlap | `packages/*/job*.ts`, `packages/chain/src/fund.ts` | none | `test/documents`, `test/forecast`, `test/reconcile`, `test/chain` | TESTED | |
| 08-04 | 8, 9 | The chain is read by an indexer and compared with the database; no hash or API answer counts as payment | `packages/chain/src/db.ts`, `verify.ts` | `/app/transactions` | `verify.test.ts`, `test/chain`, `e2e/arc` | TESTED, LOCAL CHAIN | |

## P0-09 Experience and evidence

| ID | Spec | Requirement | Implementation | API, page | Test | Status | Missing |
|---|---|---|---|---|---|---|---|
| 09-01 | 10 | Dashboard and pages on a phone | `apps/web/app/app` | all | browser tests, desktop and mobile | TESTED | |
| 09-02 | 12.1 | Demo store: 20 products, 45 days of sales, quotes, orders, part delivery, dispute, budget | `apps/web/scripts/seed-demo.ts` | none | run on a local test database | TESTED | |
| 09-03 | 12.1 | Golden flow from the invoice to the payment | all of the above | | `e2e/arc/golden` (28 steps in one run) | TESTED, LOCAL CHAIN | On Arc Testnet: from the vault to the payment, 2026-12-26 |
| 09-04 | 10, 13.2 | Export and deletion of a store's data | `services/store-export.ts`, `packages/db/scripts/delete-store.sh` | Settings | `test/mvp-procurement`, `neon-guard-test.sh` | TESTED | Deletion is done by the operator on request, not by a button |
| 09-05 | 13.3 | Pilot report template | [pilot-report-template.md](../pilot-report-template.md) | none | none | Written | A pilot: not started |

## Outside this computer

| ID | Item | Status | Needs |
|---|---|---|---|
| X-01 | `a15fb77` is live: CI, Vercel, Railway, health | Checked on 2026-12-25 | |
| X-02 | Signed-in pages; stock against ledger on production data | NOT VERIFIED | The owner: M3.2 evidence, section 9 |
| X-03 | This branch on production | NOT VERIFIED | Commit, migration and release after the owner's approval |
| X-04 | Contract, executor and transactions on Arc Testnet | Checked on 2026-12-26 for payment, limit and dispute. NOT VERIFIED for refusal, freeze, withdrawal, refund, cancellation | [Deployment guide, section 5](../deployment.md#5-arc-testnet-payments) |
| X-05 | Independent audit, pilot stores | Not started | |
