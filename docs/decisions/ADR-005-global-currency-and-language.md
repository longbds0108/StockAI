# ADR-005: Global-ready, USDC-first (currencies, exchange rates, languages, regions)

- Status: accepted (2026-12-25, owner request). Test results: `docs/evidence/global-ready.md`.
- **Partly replaced by [ADR-008](ADR-008-usdc-only.md) (2026-12-25):** new business is in USDC only, and exchange rates are gone. Languages, regions, time zones, units and whole minor units stay.
- Keeps: every M0–M3.1 rule, the Arc Testnet restriction (chain 5042002, hard-coded), the UI design and CSS.
- Overrides these points of the specification, at the owner's request: Vietnamese-only interface; one time zone (`Asia/Ho_Chi_Minh`) for display; VND as the currency of every non-Arc store; quotes compared only in one currency.
- Still outside the scope: mainnet, real payments, StableFX calls, automatic conversion of a quote.

## Decisions

### 1. An amount is a whole number of minor units plus its own currency
- `packages/shared/src/currency.ts` is the registry: USDC (6 decimals), USD, EUR, SGD, THB (2), VND, JPY (0). Another currency is one entry there; the database accepts any code of three to five capital letters and the app refuses codes that are not in the registry.
- Amounts are `bigint` in code and strings in JSON. Two currencies are never added.
- **An original amount is never converted and saved in its place.** A quote in yen stays in yen on the order, the receipt and the supplier's page. An order takes the currency of its quote. Database triggers refuse a change of currency on any quote, and on an order that is no longer a draft.

### 2. VND data is untouched
- The migration only adds columns and tables. Existing rows are labelled VND, Vietnam, `vi-VN`; no amount is rewritten.
- Amount columns keep their physical names (`price_vnd`, `total_vnd`); in code they are `priceMinor`, `totalMinor`. **In SQL, always read the currency column next to a `*_vnd` column.** Renaming them would have broken the running version during a deployment.
- API answers carry `priceMinor` + `currency`, and still `priceVnd` when the currency is VND (`null` otherwise). Inputs accept either; `priceVnd` means VND.
- The content hash of a VND order is computed as before, so approvals and supplier links made earlier stay valid (tested with a fixed hash). Orders in other currencies include the currency in the hash.

### 3. USDC is the default and the only settlement currency
- New stores default to USDC and English, except in Vietnam (VND and Vietnamese, [ADR-007](ADR-007-p0-completion.md), section 4). The owner can choose another currency. A client written before this change (time zone `Asia/Ho_Chi_Minh`, no country) still gets a VND store.
- Changing a store's currency affects new entries only.
- `settlementOf()`: only an order priced in USDC has a settlement amount, its own total. An order in another currency has none until the supplier quotes in USDC. A reference rate never decides what is paid. No payment exists yet (M5).

### 4. Exchange Rate Engine
- `ExchangeRateProvider` is the interface (`apps/web/lib/server/fx/providers.ts`). Order: Frankfurter, then the ExchangeRate-API open endpoint (its terms require the credit link shown next to an estimate). Both need no key. Only currency codes are sent.
- History is append-only (`exchange_rates`). The web role may add rows, not change them.
- A snapshot (`fx_snapshots`) records the rate into the store currency and into USDC when a quote is confirmed and when an order is submitted or approved, in the same transaction. No usable rate means no snapshot; the business event never waits for a rate.
- Safety: a rate older than 4 days is marked out of date, older than 14 days is not used; a jump above 25% against the last week is refused and logged.
- **1 USDC is taken as 1 USD.** This is an assumption, not a market price, and the screen says so.
- Rates are fetched after a page has been sent, at most once per hour for all instances. A page never waits for a provider.
- Estimates carry "≈", the date, the source, and DEMO for invented rates. Suppliers never see estimates.
- Comparing quotes in different currencies uses one rate table and is marked as an estimate. Without a rate the quote is listed as not comparable, not ranked.

### 5. Language
- Two complete catalogues, `apps/web/lib/i18n/messages/en.json` and `vi.json`. TypeScript checks the keys; a test checks that both have the same keys and placeholders. No i18n library: about 200 lines cover messages, plurals and formats.
- Language of a page: the reader's choice (cookie), then the store's language, then English. The landing page, sign-in and the workspace read this one source, and the EN / VI button on each of them writes it. The language picked for a new store is also the reader's choice (2026-12-27). It is not stored with the store, so two people can use one store in two languages.
- Texts sent to a supplier use the supplier's language, then the store's.
- Codes, not sentences, are stored for new data. Vietnamese sentences saved by earlier versions are translated when shown and stay unchanged in the database.

### 6. Country, time zone, units
- Each store has a country, locale, currency, time zone and unit system. A country suggests the others (`packages/shared/src/region.ts`); each can be changed. Countries without a profile get English, UTC and metric until the owner chooses.
- Days ("today", expiry, sales date) follow the store's time zone. Times are stored in UTC.
- Files from a US store are read month first (3/4 = March 4); elsewhere day first. An ambiguous number such as `10.000` is refused in a CSV unless the store's format settles it.
- Units stay as the owner typed them. Known units are translated for display; the unit system only changes the units a form suggests. Quantities are not converted.

### 7. Suppliers in other countries: prepared, not finished
- Recorded: country, usual currency, language, email, Incoterm. They fill in new quotes and supplier texts.
- Not calculated: customs duty, import tax, freight, landed cost.

### 8. Circle StableFX: a port only
- `apps/web/lib/server/fx/stablefx.ts` defines the interface; the only implementation is disabled and refuses. Circle opens StableFX to vetted institutions and issues the key itself.
- An adapter needs its own milestone, Circle's approval, Arc Testnet only, and the owner's approval of every trade.

## Rollback
Deploy the previous code first; it reads every amount as dong, so do this before anyone saves an amount in another currency. The script `packages/db/prisma/rollback/20261225120000_global_currency.down.sql` refuses to run while such amounts exist. `drill.sh` tests both cases.
