# Threat model: escrow vault and payments on Arc Testnet

Scope: `MerchantVault`, `MerchantVaultFactory`, the owner's Circle wallet (opened with a code by email, [ADR-009](../decisions/ADR-009-email-code-sign-in-and-wallet.md)), the payment worker and its executor, the supplier and resolver pages. Test USDC on Arc Testnet (chain 5042002) only. The design and its reasons are in [ADR-006](../decisions/ADR-006-m4-escrow-vault.md); this page lists who could do harm, what stops them, where that is tested, and what is left.

**This is the developer's own review, not an independent audit. The contracts must not hold real money without one.**

## Who holds what

| Holder | Key | Can do | Cannot do |
|---|---|---|---|
| Owner | Their mailbox (sign-in and wallet codes) | Deposit, withdraw to their own wallet, authorize orders, accept a delivery, freeze, lower limits | Raise limits above 2 / 4 / 8 / 4 test USDC, pay an address that is not an allowed supplier through the vault |
| Payment worker | Circle API key and entity secret | `fundOrder(id)` for an order the owner authorized | Choose an amount or address, withdraw, change anything. The adapter refuses every other call before Circle sees it |
| Web server | None | Prepare a request and check the result | Sign |
| OCR and forecast worker, assistant | None | Nothing on the chain | They do not import the chain code; the worker refuses to start with Circle credentials |
| Supplier | Own wallet | Confirm, reject, declare shipment, open a dispute, accept a settlement of their order | Take money without the owner or the resolver |
| Resolver | Own wallet | Split the amount of a disputed order between its supplier and the vault | Name another receiver, touch an order that is not disputed |

## Threats

| # | Threat | What stops it | Test | What is left |
|---|---|---|---|---|
| 1 | An order is paid twice | An id leaves `Authorized` once and is never used again; one open operation per order; the same key for every retry at Circle | `test_01_02_03_onceOnly`, web `chain.test` (repeated steps, crash after the provider's yes) | – |
| 2 | A payment is shown that did not happen | Only an event of a known vault, read from the chain and compared with the stored request, confirms anything. A hash or an API answer is not proof | `verify.test`, `chain.test` | One RPC server is the source |
| 3 | The web server is taken over | It holds Circle's testnet API key, which moves nothing without the owner's code and confirmation, and never the entity secret. The browser builds the calls again and compares them before Circle's window opens | `sameCalls` in `chain.test` | A changed **page** could show one thing and sign another |
| 4 | Executor credentials stolen | The contract gives the executor one function | `test_callers_everyoneElseIsRefused`, `payment-worker.test` | Orders funded earlier than planned. The owner switches the executor or freezes |
| 5 | Somebody controls the owner's mailbox | Limits fixed at deployment; money leaves to the owner's wallet or an allowed supplier only; wallet codes need a fresh email each time a page is opened | `test_policyBounds`, invariants, `owner-wallet.test` | They control the sign-in and the wallet too, and can withdraw the free balance |
| 6 | Owner's mailbox lost for good | None. The same email opens the wallet on any device, but there is no second way in | – | The free balance is lost |
| 7 | A supplier's address is swapped | The supplier signs a one-time text; the owner confirms by phone; the address is fixed for each order | `chain.test` (payout wallet) | The owner is fooled in both ways |
| 8 | Reentrancy, a false or short token transfer | State first, token last, `nonReentrant`, balances compared | `test_06_…`, `test_16_…`, `test_18_…` | – |
| 9 | Resolver decides wrongly or never | Fixed receivers; after 7 days both sides can settle | `test_T13_…`, `test_T14_…` | A wrong decision is final. Without a decision and without agreement the money stays locked (ADR-006, N1) |
| 10 | A dispute opened only to hold the money | At most 4 test USDC in all | `test_lockedLimit_…` | Locked until resolved |
| 11 | A vault made by a stranger through the public factory | Owner, executor and resolver are compared before the app accepts it | `verify.test` | – |
| 12 | Links to suppliers and resolvers leak | Random token, only its hash stored, kept in the part of the address that is not sent to servers, expiry, revocation, rate limit | `procurement-hardening.test`, `supplier-link-end.test`, `chain.test` | Whoever has the link can answer for the supplier until it expires, and can read that order until 30 days after the delivery deadline (longer while money is held), unless the store revokes it. Money still needs the supplier's wallet |
| 13 | Data of one store is seen by another | Every query is bound to the store; foreign ids answer "not found" | `tenancy.test`, `chain.test` | – |
| 14 | Text in an invoice or message gives orders to the software | Read by fixed rules; prefills a form that a person checks; the assistant has no tool that writes | `quote-text.test`, `assistant.test`, `boundaries.test` | A wrong number the person does not notice |
| 15 | Trade details become public | Only amounts, addresses and hashes go on the chain | `terms.ts` | Amounts and the partners' addresses are public for ever |
| 16 | Money locked for ever | Every state except a dispute ends by a deadline of at most 90 days | `invariant_…` | Four ways, listed in ADR-006, 4.3, row 17 |

## The token itself

USDC on Arc can block an address, and its transfers run in code of the Arc nodes. Two consequences:

- A blocked supplier cannot receive a payment: the whole release fails and the money stays locked. The resolver can send all of it back to the vault. Seen while simulating: Arc refuses even well-known test addresses.
- A test chain cannot show how the real token behaves. `contracts/scripts/simulate-arc.mjs` runs deposit, three orders (paid, split after a dispute, declined) and a withdrawal with the real token on the real network, in one read-only call. Run it before every deployment.

## Static analysis

Slither 0.11.6 (`slither . --filter-paths "node_modules|test|script"`, 2026-12-25): **no High**. Read one by one:

| Finding | Severity | Judgement |
|---|---|---|
| `incorrect-equality` in `_spent` (2) | Medium | Intended. Both sides are the number of a UTC day or a 30-day window, not a balance |
| `uninitialized-local` `deadline` in `refundExpired`, `openDispute` (2) | Medium | Not a defect. Both branches set it and the third reverts |
| `timestamp` (13) | Low | Intended. Deadlines are at least one hour apart; a block producer's few seconds change nothing |
| `assembly` (1) | Informational | Raises an error code that was computed before; touches memory only |

## Results

Unit, fuzz, invariant and coverage numbers: [MVP-FINAL.md](../evidence/MVP-FINAL.md).
