# Backlog

Known limits and maintenance work that nobody is working on yet. Date: 2026-12-25. Limits of the MVP as a whole: [known limitations](known-limitations.md).

**P1**: do before real pilot stores rely on it. **P2**: do when the area is touched again. No known error loses data or moves money. Limit 1 can leave a wrong purchases figure; the screen says so when the reversal is refused.

## Missing P0 parts

None is left unbuilt. What is only partly done, or could not be checked on this computer, is in [P0 traceability](evidence/P0-traceability.md) and [known limitations](known-limitations.md).

## P1

| # | Limit | Why it matters | Way out today | Proposal |
|---|---|---|---|---|
| 1 | A wrong receipt recorded before a stock count cannot be reversed directly | The count puts the quantity right. The **purchases** figure of that period and the **average cost** still contain the wrong receipt, and so does the cost of sales made in between | Two ways, see [below](#a-wrong-receipt-that-still-counts-in-money) | The adjustment described there. Not started |
| 2 | Signed-in pages were never checked on production by the developer | Old VND stores are covered by tests with synthetic data only | Owner's checklist, M3.2 evidence section 9 | Repeat after each release |
| 3 | Sales from CSV or a POS, and daily sales entered without reducing stock, have revenue but no cost | The period then has no gross profit | Record sales so that they reduce stock | Ask for the cost at import |
| 4 | Two people writing the same product during a deployment may have to try again | Seen in tests only; nothing is lost or saved twice | Deploy at a quiet hour | None planned |
| 5 | Dependency updates below, group A | Not exploitable as used today; a later change could make them so | None needed | One commit with overrides, then the full test run |
| 6 | GitHub Actions on the Node.js 20 runtime, below | Runs are already forced onto Node.js 24; the old versions may stop working | None needed | Change the workflow after approval |

## P2

| # | Limit |
|---|---|
| 7 | A movement recorded after a count but dated before it is added on top of the count. The count history shows the order of recording |
| 8 | The "last counted" date stays after that count is reversed |
| 9 | A receipt entered late does not change the cost of sales recorded before it |
| 10 | Delivery fees, duty and tax are not part of the cost |
| 11 | Overstock value is the whole stock of the marked products, not only the surplus |
| 12 | A product bought in two currencies (older records and USDC) has no value until a person enters its cost in USDC |
| 13 | Speed was measured on one development machine, not on Vercel and Neon. Write times were measured before the last locking change |
| 14 | A revenue report over a year takes about 0.7 s with 146,000 sales |
| 15 | A plain button pressed in the first moments after a page opens, before it is ready, does nothing; it has to be pressed again. Forms already wait (`a705fb6`). Seen once in a browser test on an overloaded machine, on "Approve this order" |

## A wrong receipt that still counts in money

Measured on 2026-12-25 with SYNTHETIC data: opening stock 30 for 300,000 ₫, a receipt of 48 for 576,000 ₫ entered by mistake, a count of 54.

| Situation | Stock | Average cost | Purchases of the period |
|---|---|---|---|
| Receipt reversed **before** any count | 30 | 10,000 ₫ | 0 ₫: right |
| Count made, receipt left as it is | 54 | 11,231 ₫: too high | 576,000 ₫: wrong |
| **Way A:** reverse the count, reverse the receipt, count again | 54 | 10,000 ₫ | 0 ₫: right |
| **Way B:** Finance → enter the cost of the stock on hand (10,000 ₫) | as counted | 10,000 ₫ | 576,000 ₫: still wrong |

- **Way A** keeps every line: the wrong ones, their reversals and the new count, each with person, time and reason. Do it at a quiet moment, with the shelf counted again. It is refused, without harm, when goods sold since would push stock below zero in between.
- **Way B** adds a cost entry with a reason and an activity log line. Use it when way A is refused.
- Neither way changes the recorded cost of sales made in between. Revenue is never affected.

### Proposal: adjusting a financial document

A description only. No milestone, no code, no migration until the owner asks for it.

**Principle:** a recorded document is never edited or deleted. A mistake is answered by a second record that points to the first. Money and quantity stay separate: this never moves stock.

1. The person opens the wrong receipt and chooses "Adjust amount": either the amount is **void**, or the **right amount** is entered, in the currency of the original.
2. A reason is mandatory. A photo or invoice can be attached.
3. The screen shows purchases before and after. It shows the average cost separately and offers to enter the right one: that cannot be calculated from the document, because the count has already changed the quantity.
4. On saving, one transaction writes the adjustment, the cost entry if one was entered, and the activity log line with old value, new value, person and time.
5. The original stays visible, marked "adjusted", with a link in both directions.
6. An adjustment is undone only by a further adjustment.

| Point | Proposed |
|---|---|
| Record | New append-only table: store, movement adjusted, old and new amount, currency, reason, document, person, time, adjustment it undoes. Update and delete refused by the database, as for the ledger |
| Permission | `finance.manage`. One idempotency key per intent, store locked, one open adjustment per receipt |
| Purchases report | Three figures: recorded, adjustments, net. An adjustment counts on the day it is made; the figure of the old period stays as it was reported, with a mark |
| Sales already made | Their cost is not rewritten. The report names the difference |
| Exchange rates | None. A wrong currency means void, then a new record |

**Question for the owner, only if this is built:** should an adjustment change the old period instead of the current one? Reversing a line today removes it from its old period.

## Dependency warnings

`pnpm audit --prod` on 2026-12-25: 0 critical, 4 high, 1 low. "Exploitable" means: can somebody reach the faulty code in StockAI as it is built today.

| Group | Package | Severity | Comes from | Exploitable here? | Fixed in |
|---|---|---|---|---|---|
| A | `ws` 8.21.0 | High: memory exhaustion by a hostile WebSocket peer | `viem` | **No.** Chain access uses HTTP only (`http()` in `circle/modular.ts`); no WebSocket is opened or served | 8.23.0 |
| A | `zod` 3.25.76 | High: memory exhaustion by a huge array | `@circle-fin/modular-wallets-core` → `web3` → `web3-validator` | **No path found.** The Circle SDK uses one error class of `web3`, not its validator. StockAI's own validation uses zod 4.6.7, which has the fix | 4.6.6 |
| B | `effect` 3.20.0 | High: slow regular expression | `prisma` → `@prisma/config` | **No.** Part of the Prisma command line, which reads our own configuration on a developer's machine or in CI | 3.22.1 |
| B | `mysql2` 3.24.4 | High: SQL injection in one MySQL mode | `prisma` | **No.** Part of the Prisma command line. StockAI uses PostgreSQL through `pg` | 3.25.0 |
| C | `@simplewebauthn/server` 9.0.3 | Low: a passkey can claim a false manufacturer | Direct; Auth.js 5 supports only version 9 | **No.** Sign-in asks for no manufacturer certificate (`attestationType: "none"`), so nothing depends on it | 13.3.2 |

No critical or high warning is exploitable today, so none blocks a release.

- **A:** `ws` can be raised with a pnpm override inside the same major version. `zod` cannot be forced from 3 to 4 under `web3-validator` without risk; wait for Circle's SDK, or test an override on its own.
- **B:** raise with the next Prisma release, or by override.
- **C:** wait for Auth.js. Do not start to rely on passkey attestation before that.
- **No WebSocket transport** until `ws` is updated.

**Checked again on 2026-12-25 for sign-in, wallet and payment,** at commit `2bd0fe3`, with the development dependencies too (the two workers are bundled, so `--prod` alone does not see all of their packages). The list is the same: 4 high, 1 low.

| Path | What was looked at | Result |
|---|---|---|
| Payment worker, OCR and forecast worker | The packages inside the built files | None of the four high ones is in them |
| Owner's wallet and Treasury (web) | `ws` and `web3` are in the server files, brought by Circle's SDK and `viem` | Not used: the SDK takes one error class (`ResponseError`) from `web3`; all chain access is HTTPS; nothing opens or serves a WebSocket |
| Sign-in with a passkey | `@simplewebauthn/server` 9 | Low: no manufacturer certificate is asked for |
| Database | `effect`, `mysql2` | Only in Prisma's command line, not in a running service |

## GitHub Actions

GitHub warns that these versions target the retired Node.js 20 and are forced to run on Node.js 24. The workflow is **not changed yet**; it needs the owner's approval.

| Action in `ci.yml` | Proposed | Runtime of the proposed version |
|---|---|---|
| `actions/checkout@v4` | `v7` (latest 7.0.1) | Node.js 24 |
| `actions/setup-node@v4` | `v7` (latest 7.2.0) | Node.js 24 |
| `pnpm/action-setup@v4` | `v6` (latest 6.1.1) | Node.js 24 |
| `actions/upload-artifact@v4` | `v7` (latest 7.0.2; `v5` still uses Node.js 20) | Node.js 24 |
| `gitleaks/gitleaks-action@v2` | `v3` (latest 3.0.0) | Node.js 24 |

Change them in one commit without product code, on a branch, and read the CI result before merging. `gitleaks-action` belongs to a third party: pin it to a full commit hash.
