# ADR-008: USDC is the only currency for new business

- Status: accepted (owner's brief "Complete MVP Implementation", 2026-12-25)
- Replaces: the multi-currency parts of ADR-005, and the VND defaults for stores in Vietnam in ADR-007 section 4
- Keeps from ADR-005: languages, regions, time zones, units, amounts as whole minor units with their currency

## Decision

1. Every new price, quote, order, sale, cost and refund is in **USDC** (6 decimals). There is no currency choice.
2. The API accepts only `USDC` where a currency can be sent. Anything else is refused with `USDC_ONLY` or a validation
   error. It is never converted and never relabelled.
3. Exchange rates are gone: no provider, no refresh, no estimated amounts. The tables `exchange_rates` and
   `fx_snapshots` stay, because they hold history; nothing writes to them.
4. New stores start in English and count in USDC, in every country. Vietnamese is the second language. The country only
   suggests time zone, number format and units.
5. Orders of an Arc Testnet store are settled on chain only. Recording a payment by hand stays for stores that are not
   on Arc, so that orders already in progress can be finished.

## Amounts recorded before this decision

They keep their number and their currency. Changing the symbol of an old amount would change its value.

| Old record | What happens |
|---|---|
| VND price of a product | Shown as "price recorded before"; not used for new sales until a USDC price is entered |
| VND catalog price or quote | Readable; cannot price a new order; left out of the comparison |
| VND order in progress | Can still be approved, received, paid by hand and closed in VND |
| VND sales, costs, stock value | Stay in reports as a separate total; never added to USDC |
| Stock that was bought in both | The value is reported as "two currencies", not added |
| Invoice printed in another currency | Read as before, but the money fields start empty and a person enters USDC amounts |

## Data and rollback

- No migration rewrites or deletes an amount. The database defaults for new rows change from `VND` to `USDC`; the
  application always writes the currency itself.
- Column names that end in `_vnd` stay. They hold minor units of the currency in the same row (ADR-005).
- Rollback: deploy the earlier version. It reads USDC amounts, because it already supported them.
