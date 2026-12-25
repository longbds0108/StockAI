# Global-ready, USDC-first: evidence

Date: 2026-12-25. Base commit: `539daa1`. Commit: the one titled "Global-ready: currencies, exchange rates, languages, regions".
Data: every store, product, supplier, quote and rate used in the tests is SYNTHETIC. Rates in browser tests are fixed DEMO rates.

**Status: complete and tested on the development machine. Not deployed and not checked on staging yet.**
Scope kept: no M4 work, no contract, no transaction, no mainnet, no payment. Design and reasons: [ADR-005](../decisions/ADR-005-global-currency-and-language.md).

## 1. What was asked and what exists

| Request | Result | Proof |
|---|---|---|
| USDC by default | New stores: USDC, English | `global.test.ts`, E2E `global` |
| USDC settlement on Arc Testnet | An order quoted in USDC has a settlement amount (its own total); any other order has none. **No payment is built (M5)** | `global.test.ts` |
| Several currencies, quotes in the original one | USDC, USD, EUR, SGD, THB, JPY, VND; one entry adds another | `currency.test.ts`, `global.test.ts`, E2E: yen quote and order in a USDC store |
| Exchange rates: provider interface, history, snapshots | Two providers with fallback, append-only history, snapshot at quote confirmation, order submission and approval | `global.test.ts` |
| Languages | English (default) and Vietnamese, about 1,400 texts each | `i18n.test.ts`; E2E opens 27 pages in English, also at phone width, and finds no Vietnamese and no raw key |
| Time zone, dates, units, currency by country | Per store; US files are read month first | `currency.test.ts`, `global.test.ts`, `invoice-global.test.ts` |
| Country, locale and currency per store | Settings → Store | E2E `global` |
| Original amounts kept | Never converted in place; the database refuses a currency change on a quote or a submitted order | `global.test.ts` |
| Suppliers abroad (preparation) | Country, currency, language, email, Incoterm recorded | `global.test.ts`, E2E `global` |
| StableFX (preparation) | Interface only, switched off, refuses every call | `global.test.ts` |
| VND data untouched | The migration adds columns and tables only | section 3 |
| UI unchanged | Same layout and CSS. New fields and texts only | screenshots read by hand, desktop and phone |

## 2. Test run

| Check | Result |
|---|---|
| Lint, typecheck, build (web and worker) | pass |
| Web, unit and database tests | 301 passed, 1 skipped (a measurement that runs on request) |
| Other packages | 156 passed: shared 33, domain 44, documents 21, forecast 48, worker 10 |
| Browser, full run of 44 | 42 passed, 1 failed, 1 skipped (passkey on a phone, as before) |
| Browser, the failed test after its correction | the 2 `global` tests, twice each: 4 passed |

The one failure was in the new test, not in the app: it took the English country names "Côte d’Ivoire" and "São Tomé" for Vietnamese. Only that test file changed afterwards, so the other 42 were not repeated.

Baseline before this work (`f34d9e9`): web 257 passed, 1 skipped; packages 148; browser 41 passed, 1 skipped. All earlier browser tests still pass. Their only edit: they now choose Vietnam and VND when they create a store, because the default changed, and they run with the Vietnamese interface.

Found by these tests and fixed: a rolled-back migration could not be applied again; seven places showed text keys or codes instead of words; the supplier page was wider than a phone screen in English.

## 3. Migration and rollback

| Check | Result |
|---|---|
| Backup and restore of a database with this schema | pass, 45 tables identical |
| Rollback while a USDC amount exists | refused, nothing changed |
| Rollback and re-apply on VND data | pass, every row identical |
| `migrate-neon.sh` on a local database at the previous release | pass; run twice; role passwords unchanged; refuses a host that is not Neon |
| The previous release (`539daa1`) on the new schema, as between the migration and the deployment | pass: its own web tests, 257 passed, 1 skipped |
| On Neon | **not run yet** |

The approval hash of a VND order is compared with a value recorded before the change, so earlier approvals stay valid.

## 4. Not verified

- Anything on staging: the Neon migration, live exchange rates from Vercel, the English interface there. The two rate services answered by hand from the development machine on 2026-12-25 with all five currencies.
- The assistant in English with the real model. Its rules now ask for English answers; only the labelled sample answers were tested.
- The English and Vietnamese texts were not reviewed by a professional translator.

## 5. Limitations

- **1 USDC is taken as 1 USD.** It is an assumption, not a market price, and the screen says so.
- Rates are daily reference rates, not offers. They start on the first day of use; there is no older history.
- OCR reads Vietnamese and Latin letters. Japanese and Thai invoices need manual entry. On 13 rendered synthetic images it found the currency for `$`, `S$`, `€`, `đ` and every three- or four-letter code, but it cannot read the signs `¥` and `฿`: the draft then uses the store currency and says so.
- The dashboard shows no revenue and no stock value ("—"). Neither has been built, so there is no total that could mix currencies.
- No customs duty, import tax, freight or landed cost.
- Units are named and suggested by region; quantities are not converted (kg to lb).
- A store's currency can be changed; earlier amounts keep theirs, so one list can show two currencies. Totals are never added across currencies.
- Once a store has saved an amount in another currency, going back to M3.1 code is not possible (see the ADR).
- The foreign key name of `order_escrow_terms.supplier_wallet_id` differs from Prisma's default since M3. It has no effect.
