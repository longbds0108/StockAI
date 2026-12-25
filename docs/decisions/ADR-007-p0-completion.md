# ADR-007: Payments by hand, inferred sales, scheduled stock check, store defaults

- Status: accepted (2026-12-25) with the brief "Complete MVP Implementation", except section 4: the VND default is replaced by [ADR-008](ADR-008-usdc-only.md). Test results: `docs/evidence/P0-completion.md`.
- Specification: 3.1 (rules 3 and 5), 5.1 to 5.3, 6.2, 7 (`record-payment`), P0-04, P0-06.
- Changes ADR-005 in one point: the defaults of a new store (section 4 below).
- Out of scope: bank connections, automatic transfers, chain payments (M4, M5), repairing stock automatically.

## 1. Payments recorded by hand

- `order_payment_entries` holds what a person says happened, in order: `PAYMENT`, `VOID` (takes one payment back), `CREDIT_TERMS` (the supplier agreed to a later day), `RECONCILED` (a person compared the totals). Rows are never edited or deleted. The database refuses it for every role.
- The status is worked out from the entries, never stored: `NOT_RECORDED`, `MANUALLY_RECORDED`, `RECONCILED_MANUAL`, `NEEDS_REVIEW`. No status says "verified". The screen says that StockAI moved no money and asked no bank.
- **Owed:** before the goods side is settled, everything still expected plus delivery. Under review or closed, only the good units that arrived plus delivery. Canceled: nothing.
- **Closing an order** needs the goods side (unchanged) and one of: paid in full; the difference accepted by the owner with a reason; credit terms whose day has not passed. Too much paid needs review first. Otherwise the answer is `409 ORDER_NOT_SETTLED`.
- **This changes existing behaviour:** until now an order could be closed without a word about payment. Orders that are already closed stay closed, with status "not recorded".
- Only the owner records (`payment.record`, specification 7). Managers see amounts. Staff and viewers see the status only.
- An Arc Testnet demo store takes no payment by hand, so a typed payment never stands next to on-chain money. Closing is not tied to payment there until M4.

## 2. Sales inferred from stock counts

- Inferred = opening count + received + customer returns − supplier returns − shrinkage − closing count − sales already recorded for those days.
- **It is never stored as a sale.** It is worked out again for each forecast run and kept with that result, with the count it comes from. So it cannot change stock, revenue or cost, and a sale recorded later is taken off by itself.
- Sales lines in the ledger are part of what is gone. They are not added again.
- Nothing is inferred when the figures cannot carry it. The product page says why:

| Reason | Rule |
|---|---|
| Not possible | The result is negative: a wrong count, a missing receipt or too many recorded sales |
| Goods missing, cause unknown | Every day has recorded sales, and more is gone |
| Sold out when counted | Closing count 0: real demand is unknown |
| Dates do not match | A receipt, return or loss was dated on the other side of a count than it was recorded (5 minutes tolerance) |
| Counts too far apart | More than 31 days |
| Unusually high | More than 5 times the usual sales, and at least 5 a day |

- A count before noon closes the day before. From noon on it closes its own day. Two counts within 12 hours are one: the later one stands.
- **Unrecorded loss cannot be told from sales.** Shrinkage that nobody recorded is inside the inferred figure. This is why confidence is always LOW and the screen says "estimate".
- **Use in the forecast:** only while fewer than 14 days of the last 28 have recorded sales. With an owner's estimate, or with some recorded sales, at least 7 inferred days are needed. Method `INFERRED_MEAN`: the average of recorded and inferred days, no backtest, no range. With enough recorded days, inferred ones change neither method, level nor confidence.
- Algorithm version `m2.2.0`. Results of earlier versions stay as they are.

## 3. Scheduled stock check

- One job per store and local day in the existing outbox (`STOCK_RECONCILE`), in its own lane of the existing worker.
- One SQL statement reads both figures, so a sale saved at that moment is seen in both or in neither.
- A difference is stored in `stock_mismatches`, written to the activity log once, and shown to the owner and managers on the dashboard and the inventory page. It is closed when both figures agree again.
- **Nothing is repaired.** Either figure may be the wrong one. A normal count does not remove a difference, because it changes both figures by the same amount.
- Findings, log lines and "job done" are one transaction. A dead worker is replaced after 10 minutes; a failing check is tried 3 times, then again the next day.
- No e-mail: notifications are P1 in the specification.

## 4. Defaults of a new store

| Store | Currency | Language | Time zone |
|---|---|---|---|
| In Vietnam | VND | Vietnamese | Asia/Ho_Chi_Minh |
| Other country with a profile | USDC | English | Of that country |
| No country | USDC | Of the reader | Of the device |
| Arc Testnet demo | USDC only, cannot be changed | As above | As above |

- The form starts with Vietnam when the reader uses Vietnamese or the device is on Vietnam time. Everything can be chosen, except the currency of an Arc Testnet demo store.
- Existing stores are not touched. Demo money and business data stay apart: every store has its own data, and its mode cannot be changed.

## Deployment

1. The owner applies migration `20261226090000_p0_payments_reconciliation` with `migrate-neon.sh`. It adds two tables, changes no row, and grants the two roles what they need.
2. Then deploy. In the wrong order the order pages and the stock check fail until the migration is applied.

Rollback: deploy the previous code first, then `packages/db/prisma/rollback/20261226090000_p0_payments_reconciliation.down.sql`. It refuses while payments are recorded, because they exist nowhere else.
