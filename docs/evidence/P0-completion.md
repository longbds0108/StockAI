# P0 completion before M4: evidence

- Date: 2026-12-25 (Asia/Ho_Chi_Minh)
- Code: branch `feat/p0-completion`, on top of `a15fb77`. **Not committed, not pushed, not on production.**
- Machine: macOS, PostgreSQL 16 (local) and a temporary PostgreSQL 18.7 (Neon's version)
- All sales, stock and payments in these tests are SYNTHETIC
- Design and choices: [ADR-007](../decisions/ADR-007-p0-completion.md), status proposed. Every requirement: [P0 traceability](P0-traceability.md)

## 1. Release of the inventory fix

`a15fb77` is live and healthy. Checks: [M3.2 evidence, section 11](M3.2-hardening.md#11-correction-of-a-movement-from-before-a-stock-count). Signed-in pages and real data are not verified: they need the owner.

## 2. What was built

| Part | Behaviour |
|---|---|
| Payment by hand | The owner records amount, day, method, reference and note. A mistake is taken back with a reason; no row is ever edited. An order closes only when the goods side is settled and it is paid, on valid credit terms, or the difference was accepted. Nothing is called verified by a bank, and no money is moved |
| Sales inferred from counts | Worked out for each forecast, never stored as a sale. No stock movement, no revenue. Negative, unexplained, sold-out, unclear, too long and implausible periods give no figure and say why |
| Daily stock check | Existing outbox and worker. Compares stock with the ledger, warns the owner and managers, writes the activity log. Repairs nothing |
| Defaults of a new store | Vietnam: VND, Vietnamese, Vietnam time. Other countries choose. Arc Testnet demo: test USDC only. Existing stores are not touched |

## 3. Test results

| Check | Result |
|---|---|
| `pnpm lint` | pass |
| `pnpm typecheck`, `pnpm build` | Not run on the final tree: work moved on to the USDC-only MVP. They run again in the final test round |
| Packages | 207 passed: shared 35, db 6, domain 72, forecast 63, documents 21, worker 10 |
| Web tests, PostgreSQL 16 | 387 passed, 0 failed, 2 skipped (measurements that run only on request) |
| Browser, all 52 tests, PostgreSQL 16 | 51 passed, 0 failed, 1 skipped (adding a passkey runs on desktop only, by design) |
| Browser, all 52 tests, **PostgreSQL 18.7**, web as `stockai_web`, worker as `stockai_worker` from its production bundle | **Not completed.** Stopped by hand part way, because the store currency rules were about to change. It does not count |
| Web tests, PostgreSQL 18.7, everything as `stockai_web` | 373 passed, 14 stopped by a missing permission (below), 2 skipped |
| The two new files again, each part in its own role: preparation as owner, web as `stockai_web`, worker as `stockai_worker` | 14 passed |
| Upgrade from the released schema to this one, PostgreSQL 18.7 (`neon-guard-test.sh`) | 22 passed: migration, grants, refusals |
| Backup, restore, rollback and re-apply (`drill.sh`) | 9 of 9 steps passed. 50 tables, 14,058 rows identical after restore |

**The 14 in detail.** No application step failed for lack of a permission:

- 6 are the known tests that try to edit history on purpose. The database refuses before the trigger that the test expects can answer.
- 5 in `inferred-sales.test.ts` prepare old data by switching a trigger off, which only the owner of the database may do.
- 3 in `reconcile.test.ts` run the worker's job as the web role. Being refused is right: only the worker may write findings.

The last 8 passed when each part ran in its own role.

## 4. Business cases covered

| Feature | Cases | Files |
|---|---|---|
| Payment | paid in part and in full; too much; taken back; future day; other currency; short delivery; goods missing; valid and expired credit terms; manager, staff and other store; repeated request; ten at once; Arc demo store refused; history cannot be changed | `packages/domain/src/payments.test.ts` (12), `apps/web/test/payments.test.ts` (14) |
| Inferred sales | golden case; recorded sales taken off once, also with two sources; sale line in the ledger not counted twice; negative; loss; sold out; receipt typed late; corrected receipt; cold start; enough recorded days; many random cases; other store | `packages/forecast/src/infer.test.ts` (15), `apps/web/test/inferred-sales.test.ts` (5) |
| Stock check | equal; different; closed again; missing stock figure; selling at the same time; two workers; dead worker; failing check; tries used up; other store | `apps/web/test/reconcile.test.ts` (9) |
| Together, in the browser | store defaults; closing an order; inferred sales and a stock warning. Desktop and mobile | `apps/web/e2e/p0-completion.spec.ts` (3) |

The cold-start and golden cases of the forecast that existed before are unchanged and pass.

## 5. Existing tests that changed

| Test | Change | Why |
|---|---|---|
| `procurement.test.ts`, `procurement-hardening.test.ts` | They closed an order without any payment. They now first expect the refusal, then record a payment or credit terms, then close | Specification 6.2; the owner asked for this rule |
| `apps/worker/src/config.test.ts` | The error text lists the third job | New job |

No assertion was removed or loosened and no test was switched off.

## 6. Found and fixed on the way

- The explanation of a forecast gave the number of inferred days and their total for two different ranges.
- Two sentences about unusable counts stayed Vietnamese on English pages.
- `drill.sh` failed when the database address had no user name: `psql` fills it in, Prisma does not. The instruction in the script now says so.

## 7. Limits

- Not on production. The migration must be applied by the owner **before** the code is deployed.
- Loss that nobody recorded cannot be told from sales, so inferred sales are always an estimate with low confidence.
- Inferred sales were tested with synthetic counts only. How close they come to a real shop is unknown.
- Orders closed before this change stay closed, with "not recorded" as payment status.
- Speed was not measured for these changes.
- Other P0 parts are still missing: [backlog](../backlog.md#missing-p0-parts).
