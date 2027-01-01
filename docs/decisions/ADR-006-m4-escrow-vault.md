# ADR-006: M4 escrow vault on Arc Testnet

- **Status: accepted for building, 2026-12-25,** by the owner's brief "Complete MVP Implementation" (sections 6 and 7), which asks for these contracts, the owner's wallet, the executor and the indexer. Built and tested on a local chain. **Nothing is deployed**: a deployment and every transaction still need the owner's separate approval (gate B).
- Questions N1 to N4 of section 13 were built as recommended there, because the brief leaves ordinary technical choices to the developer: ADR-001 stays unchanged for disputes without a decision; stages at least 1 hour apart and 90 days in all; ceilings of 2, 4, 8 and 4 test USDC fixed at deployment; the resolver is not the owner. They cannot be changed in a deployed contract. **On 2026-12-25 the owner confirmed N2, N3 and N4.** The same day the owner accepted N1 (a dispute without a decision has no automatic end) **for testnet only, not for mainnet or real assets**, and chose `stockai-bay.vercel.app` as the testnet domain for now (Q7). The first run uses `localhost`, apart from the public site.
- Names that changed while building: the unused M3 table `order_escrow_terms` stays as it was, because migrations only add. Its place is taken by `escrow_terms`, with the attempt number, the terms hash and strict deadlines. A supplier's request for changes is stored in `supplier_change_requests`.
- **Changed on 2026-12-26 by [ADR-009](ADR-009-email-code-sign-in-and-wallet.md):** the owner's wallet is no longer a passkey smart account. It is an ordinary Circle account opened with a code by email. Read "passkey" below as "the owner's wallet". Without effect now: C12, the rows on MSCA, sponsoring and recovery in section 2, section 4.4 (recovery words), Q3, Q7 and `CIRCLE_CLIENT_KEY`. Everything about the contracts, the executor and the checks on the chain stays.
- **Changed on 2026-12-28 by [ADR-010](ADR-010-limits-set-by-the-owner.md):** vaults of the next factory have no fixed ceilings (section 4.2, N3); the owner's own limits stay.
- Follows: specification §8, §9, §11, §13 and [ADR-001](ADR-001-buyer-protection.md). Where those two differ, ADR-001 wins (it says so).
- Scope: Arc **Testnet** only (chain 5042002), test USDC only. No M5 or M6 work.
- Sources read on 2026-12-25: docs.arc.io, developers.circle.com, and read-only calls to `https://rpc.testnet.arc.io`. No transaction was sent.

## 1. Decision

Build `MerchantVaultFactory` and `MerchantVault` as specified: one vault per Arc Testnet demo store, holding test USDC in escrow. The owner's Circle passkey wallet controls it. Money can leave a vault to two places only: the owner's wallet, or the fixed supplier of one order. There is no direct transfer to a supplier and no "send to any address" function, in the contract or in the app.

M4 ends with contracts, owner screens and server checks that work **locally**. Going to Arc Testnet is a separate step with its own approval (section 11, gate B). The Circle executor that funds orders is M5.

## 2. Contradictions, now settled

**D** = decided by the owner on 2026-12-25. **P** = proposed here, part of what the owner approves with this document. Section 4.1 is the only state machine; where another text differs, section 4.1 is the one to build.

| # | Conflict | Checked against | Result | |
|---|---|---|---|---|
| C1 | The M4 brief wanted direct payments in M4 and escrow in M5 | Spec §8, §13.1; ADR-001 D1, D2: contracts in M4, executor and indexer in M5 | Escrow vault in M4, no direct payment | D |
| C2 | "Send USDC" and recipient management | Spec §8.1, §8.3: withdrawal to the owner only. ADR-001 D5: "no address parameter exists" | "Send" = withdraw to the owner's wallet, or accept a receipt. No recipient field | D |
| C3 | Payment states of the brief | Spec §6.2; ADR-001 D3 | On-chain states are those of 4.1. The brief's states describe one *operation* only (section 6) | D |
| C4 | Is M4 done with local tests, or only on testnet? | Spec §13.1: M4 "local tests", M5 "real testnet demo with approval" | M4 = local tests (gate A), then Arc Testnet (gate B), each action approved. Funding needs the Circle executor, so the full payment cycle on testnet stays M5 | D |
| C5 | Periodic reconciliation | Spec §9.4: indexer; §13.1: M5 | On demand in M4, automatic in M5 | D |
| C6 | Limits in the app or in the contract | Spec §8.2: "Hard caps"; §8.3: checked in `fundOrder` | In the contract; the app explains them | D |
| C7 | Paying in another currency than the order's | ADR-005: only an order priced in USDC settles, no conversion | Orders priced in USDC only | D |
| C8 | Folder of the decision records | Repository | `docs/decisions/` | D |
| C9 | Spec §8.3: dispute from `Funded`, full payment or full refund only. ADR-001 D3, D5: dispute from `Confirmed` or `Shipped`, partial settlement | ADR-001 amends spec §8.2 to §8.5 | ADR-001. A `Funded` order needs no dispute: the supplier can reject it, and anyone can refund it after the confirmation deadline. A split exists **only** as the outcome of a dispute (T13, T14) | P |
| C10 | ADR-001 D3: the owner proposes a cancellation. D6: owner **or supplier** | Owner's decision | Either side proposes, only the **other** side can accept, and the money goes only to the vault's free balance (T12). A **settlement** of a dispute is proposed by the owner only, as D3 and D6 both say (T14) | D |
| C11 | ADR-001 D4 wants strictly ordered deadlines and an authorization expiry. The M3 table `order_escrow_terms` allows equal deadlines and has no expiry | ADR-001 D4 | D4, enforced by the contract and by a database `CHECK`. Two more bounds in 4.1 | P |
| C12 | Spec §8.1: owner is an "externally signed demo wallet". ADR-001 D2: Circle passkey wallet | ADR-001 D2, spec §9.1 ("embedded wallets later") | The Circle passkey wallet (a smart account). The contract compares `msg.sender` with the owner's address and never asks whether the caller is a contract or uses `tx.origin` | P |

Names that change from the specification's draft interface: `refundUnshipped` becomes `refundExpired` (it covers two deadlines), `receiptDeadline` becomes `inspectionDeadline`, `resolveDispute(…, bool paySupplier, …)` becomes `resolveDispute(…, supplierAmount, …)`. All three follow from ADR-001.

The note in ADR-001 D3 that the supplier may propose a cancellation too is in place.

## 3. What was verified

| Question | Answer | Evidence |
|---|---|---|
| Is Arc Testnet as specified? | Yes: chain 5042002; USDC `0x3600…0000`, symbol USDC, 6 decimals; base fee 20 Gwei; block limit 60 M gas | RPC calls |
| Do Circle passkey wallets (MSCA) exist on Arc Testnet? | Yes | Circle: supported blockchains lists Arc Testnet with MSCA |
| Can such a wallet call **any contract**, not only move tokens? | Yes. `sendUserOperation({ calls: [{ to, data }] })`, several calls in one atomic operation | Circle: transfer tokens; batch operations. On-chain: of 60 operations sampled from accounts made by the SDK's factory (`0x0000000DF7E6…9AdD`), 30 produced events of other contracts |
| Who pays the gas? | Either of two. **Sponsored:** `paymaster: true`; on testnet Circle sponsors automatically, without a policy. **The wallet itself:** in USDC, the native gas token of Arc | Circle: transfer tokens. On-chain: both kinds seen, successful. Examples cost 0.014 to 0.09 test USDC, 0.03 including creation of the account |
| Can the sponsor's address be fixed in code? | No. The sponsor seen on these operations (`0x03df…103b`) is not the one on Circle's Gas Station page (`0x7ceA…0a25`), which was seen only with the older EntryPoint 0.6 | On-chain; meaning not documented by Circle |
| Is a transaction hash proof of success? | **No.** A bundled transaction can succeed while the owner's operation inside it failed. `UserOperationEvent.success` must be read | ERC-4337; section 7 |
| Can a lost passkey be recovered? | Only if a recovery key was registered **before** the loss. Circle cannot help otherwise | Circle: passkey recovery |
| Can signatures of the wallet be checked by a contract (ERC-1271)? | Yes, according to Circle. Not needed: ADR-001 D6 uses two on-chain calls | Circle: sign and verify |
| Do ordinary Foundry tests reproduce Arc? | No. Arc Foundry is needed for its USDC and block-list behaviour | Arc: install Arc Foundry |

**Not verified:** a call from a StockAI owner wallet to a StockAI contract (none exists); limits of Circle's free testnet sponsoring; whether the production project has `CIRCLE_CLIENT_KEY` and its passkey domain set.

**Arc rules that shape the contract**

- Native USDC (18 decimals) and ERC-20 USDC (6) are one balance. The vault uses the ERC-20 interface only, has no `payable`, `receive` or `fallback`, and never reads `address(this).balance`.
- One ERC-20 transfer writes two `Transfer` logs (6 and 18 decimals). StockAI therefore books **vault events**, never `Transfer` logs.
- A transfer to a blocked address reverts. Refunds inside the vault move no tokens, so they still work when an address is blocked.
- Several blocks may share a timestamp. Events are ordered by block number and log index. Deadlines use `<` before and `>=` after, so no moment belongs to both sides.

## 4. Contracts

`MerchantVaultFactory.createVault(owner, executor, resolver)` creates a vault, emits `VaultCreated` and keeps no rights in it. The app accepts a vault only if the event comes from the known factory and all three addresses are the expected ones, because anybody may call the factory.

`MerchantVault` has no proxy, upgrade, admin, sweep or generic call. Token, owner and resolver never change. A new vault starts with all limits at 0, so nothing can be funded until the owner sets them.

| Function | Who | Result |
|---|---|---|
| `deposit(amount)` | owner | free + amount; the exact amount must arrive |
| `withdrawFree(amount)` | owner | free − amount, paid to the owner only; works while frozen |
| `setPolicy(maxOrder, maxDaily, maxPeriod, maxLocked)` | owner | new limits; older authorizations become stale |
| `setExecutor(address)`, `setSupplier(address, allowed)` | owner | older authorizations become stale (for that supplier) |
| `freezeNew()`, `unfreezeNew()` | owner | stops or allows new authorizations and funding |
| `authorizeOrder(id, supplier, amount, termsHash, authExpiry, confirmDeadline, shipDeadline, inspectionDeadline)` | owner | `None → Authorized`; moves no money |
| `revokeOrder(id)` | owner; anyone after `authExpiry` | `Authorized → Revoked` |
| `fundOrder(id)` | executor | `Authorized → Funded`; free → locked; every limit checked again |
| `confirmOrder(id)`, `rejectOrder(id)`, `markShipped(id, proofHash)` | the order's supplier | `Confirmed`, `Refunded`, `Shipped` |
| `refundExpired(id)` | anyone | not confirmed or not shipped in time: `Refunded` |
| `acceptReceipt(id)` | owner | `Shipped → Settled`; pays the order's supplier |
| `openDispute(id, evidenceHash)` | owner or the order's supplier | `Confirmed` or `Shipped → Disputed` |
| `escalateOverdue(id)` | anyone | inspection time over: `Disputed`, never an automatic payment |
| `proposeCancel` / `acceptCancel` | owner or the order's supplier / the other one | `Refunded` |
| `resolveDispute(id, supplierAmount, decisionHash)` | resolver | `Settled`, `Refunded` or `PartiallySettled` |
| `proposeSettlement` / `acceptSettlement` | owner / supplier, after the resolver's time is over | same three outcomes |
| `getOrder`, `getPolicy`, `getTreasury`, `canFund` | view | state, and the reason why funding would fail |

**Order id:** `keccak256(abi.encode(domainTag, chainId, vault, random 32 bytes, revision))`. **Terms hash:** over the typed fields and a random salt; the text stays private in the database.

### 4.1 State machine (the only valid list)

`now` is `block.timestamp`. Before a deadline means `now < deadline`; from it on means `now ≥ deadline`. No moment belongs to both. Anything not in this table reverts.

| # | From → to | Function, caller | Condition | Money |
|---|---|---|---|---|
| T1 | `None → Authorized` | `authorizeOrder`, owner | Not frozen; supplier allowed; `0 < amount ≤ maxOrder`; terms hash not zero; deadlines valid (below); id never used | None. **Nothing is reserved** |
| T2 | `Authorized → Revoked` | `revokeOrder`, owner; anyone from `authExpiry` | – | None |
| T3 | `Authorized → Funded` | `fundOrder`, executor | Before `authExpiry`; not frozen; same policy version and supplier version as at T1; `free ≥ amount`; all four limits | free → locked; counters + amount |
| T4 | `Funded → Confirmed` | `confirmOrder`, supplier | Before `confirmDeadline` | None |
| T5 | `Funded → Refunded` | `rejectOrder`, supplier | – | locked → free |
| T6 | `Funded → Refunded` | `refundExpired`, anyone | From `confirmDeadline` | locked → free |
| T7 | `Confirmed → Shipped` | `markShipped`, supplier | Before `shipDeadline`; proof hash not zero | None |
| T8 | `Confirmed → Refunded` | `refundExpired`, anyone | From `shipDeadline` | locked → free |
| T9 | `Shipped → Settled` | `acceptReceipt`, owner | Before `inspectionDeadline` | locked → the order's supplier |
| T10 | `Confirmed → Disputed`, `Shipped → Disputed` | `openDispute`, owner or supplier | Before `shipDeadline` / before `inspectionDeadline`; evidence hash not zero | None |
| T11 | `Shipped → Disputed` | `escalateOverdue`, anyone | From `inspectionDeadline` | None. Never an automatic payment |
| T12 | `Funded`, `Confirmed` or `Shipped → Refunded` | `proposeCancel`, owner or supplier; then `acceptCancel`, the **other** one | Proposal open, same nonce, state unchanged since | locked → free. The supplier can never receive money this way |
| T13 | `Disputed → Settled`, `Refunded` or `PartiallySettled` | `resolveDispute`, resolver | `0 ≤ supplierAmount ≤ amount`; decision hash not zero | `supplierAmount` → the order's supplier, the rest → free |
| T14 | same as T13 | `proposeSettlement`, owner; then `acceptSettlement`, supplier | From `disputedAt + 7 days`; proposal open, same nonce and amount | same as T13 |

- **Final:** `Revoked`, `Settled`, `Refunded`, `PartiallySettled`. No transition leaves them.
- **One open proposal per order.** A newer proposal, any state change or its expiry (at most 30 days) ends it. Accepting names the nonce and the amount, so a proposal swapped at the last moment is not accepted by mistake. Nobody can accept their own.
- **Deadlines** at T1: `now < authExpiry ≤ confirmDeadline < shipDeadline < inspectionDeadline` (ADR-001 D4). Two additions proposed here: at least 1 hour between the last three, and `inspectionDeadline ≤ now + 90 days`. The second stops a typing error, such as milliseconds instead of seconds, from locking money for centuries.
- After T3 nobody can change supplier, amount, terms or deadlines.
- After the resolver's 7 days, T13 stays possible until T14 happens. Whichever is included first closes the order.

**Can money always get out?**

| State | Someone who can always end it alone |
|---|---|
| `Funded`, `Confirmed` | Anyone, once the deadline has passed: refund |
| `Shipped` | Nobody ends it alone except the owner in time; from the deadline anyone moves it to `Disputed` |
| **`Disputed`** | **Only the resolver.** Otherwise both parties together. This is the one state without a guaranteed end (question N1) |

### 4.2 Limits

| Limit | Value (test USDC) | Counts | Resets |
|---|---|---|---|
| Per order | 2 | The order's amount | – |
| Per day | 4 | Sum of orders **funded** in this UTC day: `block.timestamp / 1 days` | 00:00 UTC = 07:00 in Vietnam |
| Per 30 days | 8 | Sum of orders **funded** in this fixed window: `block.timestamp / 30 days` | At the start of the next window. The current one runs from 2026-12-03 to 2027-01-02, 00:00 UTC |
| Reserved (`locked`) | 4 | Orders in `Funded`, `Confirmed`, `Shipped` or `Disputed`, at this moment | Falls when an order closes |

- **Calendar day in UTC, not a rolling 24 hours. Fixed 30-day windows, neither a calendar month nor rolling** (spec §8.2). Rolling windows need a list of past payments on-chain; the specification puts them at P1. The screen shows start and end of both windows in the store's time zone.
- **An authorization does not count.** The day that counts is the day of funding.
- **A refund never gives budget back,** whatever its reason. Example: 2 funded at 09:00 and refunded at 10:00 leaves 2 of 4 for that day. It lowers `locked` at once. Otherwise fund-and-refund could be repeated without end.
- A split settlement does not change the counters either: the full amount was counted at funding.
- Changing the limits, freezing or changing the executor does not reset a counter. Lowering a limit below what is already used only blocks new funding.
- **Effect at a boundary, accepted for testnet:** 4 just before 00:00 UTC and 4 just after are both allowed; around the start of a 30-day window up to 16 within little more than two days. At no moment can more than 4 be reserved, so this needs the earlier orders to be closed first.
- Proposed addition: these four values are also **ceilings fixed at deployment**. The owner can set lower limits, never higher ones. The specification asks for "configured demo limits"; so a stolen owner passkey cannot raise them. `0 < order ≤ day ≤ 30 days` and `locked > 0` must hold.

### 4.3 The cases to rule out

| # | Case | What stops it in the contract | What remains | Main tests |
|---|---|---|---|---|
| 1 | Double funding | T3 needs `Authorized` and leaves it in the same call. An id is used once for ever | – | Second call; two calls in one block; same id after revoke |
| 2 | Double release | One internal function closes an order: requires an open state, sets the final one, then moves `amount` once | – | T9 twice; T9 after T13; T13 twice |
| 3 | Double refund | The same function. A refund is an internal credit | – | T6 after T5; T12 after T6; two callers of `refundExpired` |
| 4 | Partial settlement | One number, checked against the amount; the rest is computed, not entered: `released + refunded = amount`. Only from `Disputed` | A wrong split is a wrong decision, case 15 | 0, 1, amount − 1, amount, amount + 1; from every other state |
| 5 | Unauthorized withdrawal | `withdrawFree` is for the owner, pays the owner's fixed address, and sees only `free` | Whoever holds the owner's passkey | Every other role; `free + 1` while money is locked |
| 6 | Reentrancy | State first, token call last, `nonReentrant` on every function that moves money, `SafeERC20` | – | Token that calls back into each function, also across orders |
| 7 | Replay | Id used once; proposal nonce consumed; no off-chain signature is accepted. The wallet's own nonce protects its operations. Another vault or chain has its own storage and owner | – | Old proposal after a new one; same id in two vaults |
| 8 | Executor oversteps | It can call `fundOrder(id)` only, with no amount and no address to choose. Never allowed as owner, supplier or resolver | A stolen executor funds early what the owner already authorized. The owner replaces it | Executor calls every other function |
| 9 | Frozen vault | T1 and T3 revert. All ways out keep working: T2, T4 to T14, `withdrawFree`. Freezing makes earlier authorizations stale, also after unfreezing | Deadlines keep running | Every function while frozen; old authorization after unfreezing |
| 10 | Expired order | T3, T4, T7, T9 and T10 refuse from their deadline; T2, T6, T8 and T11 open at the same second | Someone has to send the call. The app offers it; nothing runs by itself in M4 | One second before, at, after |
| 11 | Invalid deadline | The order and both bounds of 4.1, checked at T1. Values are `uint64` | – | Equal, reversed, past, zero, milliseconds, maximum |
| 12 | Supplier's wallet changed after authorization | **Before funding:** switching off the old address raises its version, T3 then refuses. **After funding:** the address is fixed for that order | The contract does not know that two addresses belong to one supplier. The app therefore switches the old one off and the new one on in **one** operation, and refuses to do only the second. If the old wallet is lost after funding: wait for the deadline, cancel together, or dispute with 0 for the supplier, then a new order | Change before T3, after T3; off and on again; new one on while the old stays on |
| 13 | Wallet access lost | Owner: nothing, the owner never changes. Recovery is mandatory before the first deposit (4.4). Supplier: deadlines refund the buyer. Executor: replaced by the owner | Passkey **and** recovery words lost: free balance lost for good | 4.4 |
| 14 | Resolver does not answer | From 7 days on both parties can settle together (T14); the resolver may still decide | No agreement either: money stays locked, shown as "unresolved" | T14 one second before and at 7 days; T13 after 7 days |
| 15 | Resolver decides wrongly on purpose | Only for `Disputed` orders, only the order's supplier or the vault as destinations, never itself; the decision hash is public | The decision is final. At most 2 per order and 4 in all. A resolver allied with a supplier could take that. Real independence of the person cannot be checked by code | Resolver calls everything; amount above the order; own address as supplier |
| 16 | USDC transfer fails | The whole call reverts: state, `free` and `locked` stay as before. A return value of false or a wrong received amount reverts too | Supplier's address blocked: the order can still end with 0 for the supplier (T12, T13). Owner's address blocked: withdrawal impossible while it lasts | Token that reverts, returns false, takes a fee; blocked address on Arc Foundry |
| 17 | Money locked for ever | Every state except `Disputed` ends by a deadline of at most 90 days | **Four ways, stated openly:** (a) a dispute without resolver and without agreement; (b) owner wallet lost with its recovery words; (c) owner's or vault's address blocked by USDC; (d) USDC sent to the vault address directly instead of `deposit`: not credited, not recoverable | Invariant: each open order except `Disputed` can be closed after its deadlines |
| 18 | Reserved more than really there | `free` and `locked` change together, and `balance ≥ free + locked` is checked after `deposit`, `fundOrder` and `withdrawFree`. T3 needs `free ≥ amount` | If the token itself took money away: new funding and withdrawals stop, refunds and payments continue as far as the balance reaches | Token that removes balance; invariant after every call |

Every other case reverts with a named error: `Unauthorized`, `InvalidState`, `InvalidAmount`, `InvalidDeadline`, `DeadlinePassed`, `DeadlineNotReached`, `Frozen`, `StaleAuthorization`, `SupplierNotAllowed`, `DuplicateOrder`, `InsufficientAvailable`, `OrderCapExceeded`, `DailyCapExceeded`, `PeriodCapExceeded`, `LockedCapExceeded`, `ProposalMismatch`, `ProposalExpired`, `AmountOutOfRange`, `TransferMismatch`, and the new `Insolvent`.

**What on-chain limits do not do.** They limit what a vault reserves for suppliers. They do not limit the owner's own wallet: whoever has the owner's passkey can withdraw the free balance to that wallet and use it outside StockAI. The screens must not claim otherwise.

### 4.4 Wallet recovery, mandatory before the first deposit

Read in the installed Circle SDK (1.0.16), **not yet tried**: registering a recovery key adds a second owner to the smart account; that key alone can later add a new passkey. So the 12 words have **full control** of the wallet, like the passkey itself.

| Step | Check |
|---|---|
| 1. The browser creates 12 words. They are never sent to the server, logged or stored | Browser test that no request holds them |
| 2. The owner writes them on paper and types them in again | Three wrong attempts start again with new words |
| 3. The owner registers the recovery key on-chain | Separate approval; one operation |
| 4. The server reads from the chain that this key is an owner of this wallet | Not from the browser's word |
| 5. **A real recovery drill:** another browser without the passkey, words typed in, new passkey added, one harmless operation signed with it | Separate approval. Recorded with its real hashes |
| 6. Only then does the app offer `deposit`. The server prepares no deposit before steps 4 and 5 are recorded, and repeats step 4 each time | API test |

- This gate is in the app and the server. The contract cannot see it: someone calling `deposit` outside StockAI passes it by.
- After a recovery the old passkey still works. If it was stolen, it must be removed too; how the SDK does that is checked in step 3 of section 11.
- A passkey is bound to one web domain. The recovery key is not.

## 5. Every requested item, and its milestone

| Item | How it maps to the vault | M4 | M5 |
|---|---|---|---|
| Circle Wallets, passkey | Existing owner wallet signs `deposit` (exact allowance and deposit in one operation), `authorizeOrder`, `acceptReceipt`, policy, freeze, withdrawal | Screens and server checks; run on a local fork, then gate B | – |
| USDC balance | Owner wallet: `balanceOf`. Vault: `free` and `locked` from `getTreasury()` at one block, with its number and time. RPC failure: "unknown", never 0 | Yes | – |
| Receive USDC | Show the owner's **wallet** address (faucet link, QR). Warn not to send to the vault address | Yes | Notify on arrival |
| Send USDC | `withdrawFree` to the owner's wallet, or `acceptReceipt` to the order's supplier. No free recipient field | Yes | – |
| Supplier wallet | Supplier proves it by signing (section 7), then the owner allows it with `setSupplier` | Ordinary wallets (EOA) | Contract wallets, if wanted |
| Payment intent | A stored operation: exact call, readable summary, hash. Cannot change after creation | Yes | Funding operation |
| Paying a purchase order | Approved order in USDC → frozen terms → `authorizeOrder` → funded → confirmed → shipped → `acceptReceipt` | Authorize and revoke. The rest locally | Funding on testnet, so the rest too |
| Owner approval | Order approval in the app (M3) **and** the owner's passkey on `authorizeOrder` | Yes | – |
| Spending limits, freeze | In the contract | Yes | – |
| Transaction verification | Section 7 | Yes | Reused by the indexer |
| Reconciliation | "Check again" for one operation; compare vault and database and show differences. Never forces a state | On demand | Indexer, schedule, alerts |
| `fundOrder` | Contract and tests; simulated executor on a local chain, refused on any other | Yes, local | Circle developer-controlled wallet |
| Supplier's on-chain actions, resolver | Contract and tests | Local scripts | Supplier screens |

Stores in normal mode, in VND or USDC, see none of this. Only stores created in Arc Testnet mode do, always marked **Testnet**.

## 6. States

**Order on-chain:** section 4.1. The database copies it from the chain together with the block it was read at. Goods and money stay independent: receiving goods never pays, paying never changes stock.

**One operation** (one signature request):

```text
CREATED → SIGNING → SUBMITTED → CONFIRMED
CREATED or SIGNING → CANCELED     (only if surely never sent)
SUBMITTED → FAILED                (seen on-chain as failed)
SUBMITTED → NEEDS_REVIEW          (unknown outcome, or the event does not match)
```

The browser stores the operation's hash **before** sending it. If the tab closes, the outcome can still be looked up. A new attempt is refused until the previous one is known to have failed or can no longer be included. A timeout is "unknown", not "failed".

## 7. Verification

**A payment step counts only if all of these hold**, read by the server from the RPC and not from the browser:

1. The RPC reports chain 5042002.
2. The transaction receipt exists and succeeded.
3. EntryPoint 0.7 logged `UserOperationEvent` with this hash, the store's owner wallet as sender, and `success = true`.
4. The expected event came from **this store's vault address**; the vault is from the known factory.
5. Order id, amount, supplier and terms hash equal the frozen terms.
6. `getOrder(id)` at that block shows the expected state.
7. This log (`chain, transaction, log index`) was not used before.

If 1 or 2 cannot be answered, the operation stays `SUBMITTED`. If 3 fails, it is `FAILED`. If 4 to 7 fail, it is `NEEDS_REVIEW`, with no paid badge.

**Two sides store the same result** (added 2027-01-01). The page and the payment worker may settle one operation at the same moment. A new vault is inserted with `ON CONFLICT DO NOTHING` and read back in the same transaction; only the side that changes the operation's state writes the audit entry. The operation is `CONFIRMED` only if the row read back has this store **and** this address. Otherwise it is `NEEDS_REVIEW`: `STORE_HAS_ANOTHER_VAULT`, or `VAULT_OF_ANOTHER_STORE`.

**Done, and the figures are late** (added 2027-01-01). The result of an operation and the vault's new figures are stored one after the other. Whoever asks for the result of a `CONFIRMED` operation also gets `vaultBehind`: the server compares `chain_vaults.synced_block` with the operation's block and reads the chain only if the copy is missing or older, for at most 6 seconds. If that fails, the operation stays `CONFIRMED`, the page says that it is done and that the figures are being updated, and it asks again by itself (after 2 seconds, then at growing intervals up to 30). The limit on requests and the permission are the same as before.

**What the owner signs.** The browser builds the call itself from the fields on the screen and compares it with the server's. If they differ, it stops. The passkey prompt cannot show the details, so the screen before it shows supplier, address, amount, network and deadlines.

**Supplier's address**

1. The owner sends the supplier a separate one-time link. The order link can never change a payout address.
2. The supplier connects a wallet and signs a text with store, supplier, address, chain 5042002, a random number and an expiry of 30 minutes. This costs nothing.
3. The server recovers the signer and compares it. The address must not be the owner's wallet, executor, resolver, a vault, USDC or zero.
4. The owner confirms by another channel (phone) that the supplier sent it, then allows it on-chain. A changed address starts again; old authorizations become stale.

A signature proves control of the address, not who the person is. Step 4 is there for that.

**Resolver's link** (added 2026-12-31). The link that shows a dispute to the resolver used to be computed from the dispute: it had no end and could not be taken back. Now it follows the supplier's link: 256 random bits, only the hash stored (`resolver_links`), 7 days, one live link per dispute (a new one replaces the old), revocable by whoever has `treasury.manage`, and dead once the dispute is closed in StockAI. Links of the earlier kind open nothing. The link still lets nobody decide: the contract accepts a decision from the resolver's wallet only.

## 8. Database

One migration that only adds, following the existing rehearsal on a Neon branch.

| Change | Purpose |
|---|---|
| `chain_vaults` | Store, address, owner, executor, resolver, creation transaction and block. One active vault per store |
| `chain_operations` | One row per signature request: kind, frozen call and its hash, operation hash, transaction, state, attempt. One active attempt per vault, order and kind |
| `chain_events` | Verified vault events; unique by chain, transaction and log index; append-only |
| `escrow_orders` | Copy of the on-chain order: state, amount, released, refunded, block read |
| `supplier_wallet_requests` | One-time links: hashed token, random number, expiry, used at |
| `resolver_links` (own migration, 2026-12-31) | Links for the resolver: hashed token, expiry, revoked at. `stockai_web` cannot delete them |
| `order_escrow_terms`: vault, on-chain order id, salt, terms hash, authorization expiry, strict deadline order | Completes the M3 table. The migration stops if the table holds rows |

- Chain and token are fixed by `CHECK`. Amounts are whole micro-USDC. Every row carries `store_id`.
- `stockai_web` gets only what it needs; `stockai_worker` gets **nothing** here.
- Relinking another owner wallet is refused once a vault exists, because a vault's owner never changes.

**Rollback**

1. `ENABLE_ARC_TESTNET=false` hides everything; nothing else depends on it.
2. The previous release runs on the new schema (checked by the compatibility tests, as in M3.2).
3. The down script removes the tables only when no operation was ever sent; otherwise it refuses.
4. A deployed contract cannot be undone. The owner freezes it, revokes open authorizations and withdraws the free balance; funded orders finish under their own rules.

## 9. Files expected to change

| Where | What |
|---|---|
| `contracts/` (new) | `src/MerchantVault.sol`, `src/MerchantVaultFactory.sol`; `test/unit`, `fuzz`, `invariant`, `arc`; test tokens; `script/DeployFactory.s.sol` (dry run by default); `foundry.toml`, pinned dependencies |
| `packages/chain/` (new) | Chain guard, ABI generated from the build, amounts, order id and terms hash, event decoding, verification |
| `packages/db/prisma/` | Schema, one migration, its rollback, `roles.sql`; grants in `scripts/neon-guard.sh` |
| `packages/domain/`, `packages/shared/` | Operation state machine, permissions for the vault, error codes, API schemas |
| `apps/web/lib/server/chain/` (new), `services/{vault,escrow,supplier-wallet}.ts`, `procurement/escrow.ts`, `circle/modular.ts`, `services/owner-wallet.ts` | Services; the disabled escrow port gets its real reading side |
| `apps/web/app/api/v1/stores/[storeId]/` | The routes of specification §7: `treasury`, `treasury/prepare` (fixed list of actions), `orders/[orderId]/chain-authorization`, `chain/operations/[id]`, `chain/reconcile` (compares, never forces a state). Added: `suppliers/[supplierId]/wallet-request`. `orders/[orderId]/execute` stays M5 |
| `apps/web/app/app/{treasury,orders/[orderId],suppliers/[supplierId],transactions}`, `app/supplier/wallet` | Existing pages and style; one new page for the supplier's signature |
| `messages/{en,vi}.json`, `.env.example`, `README.md`, `docs/evidence/M4.md`, `docs/security/M4-threat-model.md` | Texts and documents |
| `.github/workflows/ci.yml` | A contract job (needs approval) |

Not touched: `apps/worker`, forecast, OCR, inventory, finance, the assistant.

**Versions:** OpenZeppelin Contracts 5.7.0 (latest stable; 5.8.0 is a release candidate), forge-std 1.18.0, Arc Foundry v0.8.0-4 with its published SHA-256 checked, `viem` and the Circle SDK as installed (2.55.11, 1.0.16). One Solidity 0.8 compiler version is pinned when work starts.

## 10. Credentials

Typed by the owner into the provider's dashboard or their own terminal. **Never in chat.**

| Credential | Needed for | Where it lives | When |
|---|---|---|---|
| Circle **Client Key**, and the passkey domain in Circle Console | Owner wallet in the browser. Not a secret: restricted to the web domain | Vercel variable `CIRCLE_CLIENT_KEY` | Gate B (local tests need none) |
| Deployer wallet (new, test only) | Deploying the factory | Encrypted Foundry keystore on the owner's computer | Gate B |
| Resolver and supplier demo wallets (new, test only) | Their addresses at gate B, their signatures in M5 | Owner's own wallets | Gate B |
| Test USDC from faucet.circle.com | Gas of the deployer, first deposit | On those wallets | Gate B |
| `ARC_FACTORY_ADDRESS`, `ARC_FACTORY_DEPLOY_BLOCK` | Finding the factory; public | Vercel variables | After deployment |
| Circle **API Key**, **Entity Secret**, executor wallet id | Real executor | A separate payment process only | **M5, not now** |

No paid service and no RPC key is needed for M4.

## 11. Order of work, and acceptance

| Step | Work | Done when |
|---|---|---|
| 1 | Tools pinned; contracts and unit tests | Every row of section 4 has a passing test for the right caller and a failing one for every wrong caller |
| 2 | Fuzz and invariant tests | Below |
| 3 | Fork test: real Circle account code on a **local copy** of Arc Testnet, software passkey, nothing broadcast | `deposit`, `authorizeOrder`, `acceptReceipt` succeed through EntryPoint 0.7 |
| 4 | Migration, `packages/chain`, server checks | API tests below |
| 5 | Supplier address | Tests with forged, expired, reused and foreign signatures |
| 6 | Screens, English and Vietnamese, desktop and phone | Browser tests |
| 7 | Security review of the diff, threat model, evidence with real counts | **Gate A: the owner reviews. No push before** |
| 8 | Separate approvals: deploy the factory; create a vault; each kind of transaction | **Gate B** |

**Gate A, measurable**

| Criterion | Target |
|---|---|
| Contract coverage | ≥ 95% lines and ≥ 95% branches of `src/`; every uncovered branch explained |
| Fuzz tests | 0 failures at 10,000 runs per test |
| Invariants | 0 violations at 256 runs × 500 calls |
| Static analysis | 0 high or medium findings without a written reason |
| Critical or high defects open | 0 |
| Funds to any address other than owner or order's supplier | 0 in all tests |
| Earlier tests (M0 to M3.2) | All pass, none removed or loosened |
| Migration rehearsal on a Neon branch | All existing checksums identical; previous release works |
| Assistant, OCR and forecast code | Import nothing from the chain or Circle modules (a test fails otherwise) |

**Gate B, on Arc Testnet, each action approved:** factory code equals the build; owner's passkey wallet creates a vault, registers and **tries out** its recovery (4.4), and only then deposits, sets limits and a supplier, authorizes, revokes, freezes and withdraws; each step passes all seven checks of section 7. The evidence lists the real hashes. Funding, shipping and `acceptReceipt` stay "not done on testnet" until M5. If a credential or approval is missing, the result is recorded as **BLOCKED**, not as done.

## 12. Test plan

| Level | Cases |
|---|---|
| **Unit** (Foundry) | Each transition of section 4.1 allowed and refused; each role; each limit exactly at, and one unit above; each deadline one second before, at and after; stale policy, supplier and executor; freeze; partial settlement of 0, 1, amount − 1, amount, amount + 1; failing, short-paying and reentering test tokens |
| **Cases** | One test file per row of 4.3, one test per transition of 4.1 for the right caller and for every wrong one |
| **Fuzz** | Amounts and limits up to the type's maximum; deadline order; day and 30-day change; id used across orders and vaults; wrong callers |
| **Invariant** | `balance ≥ free + locked`; `locked` = sum of open orders; `released + refunded ≤ amount`, equal at the end; one final state; budget counters never fall; recipients ⊆ {owner, order's supplier}; the executor never changes a balance other than free → locked |
| **Arc** (Arc Foundry) | Double view of USDC, direct transfers not credited, blocked recipient, two `Transfer` logs, native transfer to the vault refused |
| **API** (Vitest, PostgreSQL) | Other stores, roles, repeated and simultaneous requests, wrong chain, foreign vault, wrong event, amount, order or supplier, failed inner operation in a successful transaction, RPC timeout and disagreement, database failure after chain success, changed supplier address, order changed after freezing the terms |
| **Browser** (Playwright) | Full flow on a local chain, clearly marked local, no explorer link; unknown balance; refused signature; closed tab and return; both languages; phone; VND store sees nothing |

Each result is recorded as local, fork or testnet. A simulated executor never produces a hash that looks like a testnet one.

### Threat model

| Threat | Answer | What remains |
|---|---|---|
| Owner's passkey stolen | Money can go only to the owner's wallet or an allowed supplier; freeze | The thief also controls the wallet. No remedy on-chain |
| Owner's passkey lost | Recovery before the first deposit (4.4) | Case 13 |
| Recovery words stolen | They stay on paper; the app never asks for them outside recovery | Same as a stolen passkey |
| Web server taken over | Cannot sign; the browser compares the call; seven checks | A changed **page** could show one thing and ask to sign another. A strict content security policy, new in M4, and small deposits |
| Supplier's address swapped | Signed proof, phone check, on-chain list, frozen terms | Owner fooled on both channels |
| Executor stolen | Case 8 | Orders funded early |
| Resolver dishonest or gone | Cases 14 and 15 | A wrong decision; a dispute that stays open |
| Supplier or owner opens a dispute only to hold the money | At most 4 in all; the resolver can end it at once | Money is locked until then; new orders may hit the reserved limit |
| Supplier claims a false shipment | No payment without the owner; overdue goes to dispute | Money is locked until it is resolved |
| Poisoned vault from the public factory | Owner, executor and resolver compared with the expected ones | – |
| RPC or Circle down or lying | Chain id check, state read again, "unknown" shown | One public RPC as the source of truth; a second one is M5 |
| Prompt injection into the assistant | No tool, key or import for wallet or contract | – |
| Bug in the contract | Tests, analysis, small amounts, testnet | Not an independent audit. **Never real money without one** |

## 13. Risks and questions for the owner

**Risks:** Circle's bundler is the only way in for the owner's wallet unless another one is set up; its free sponsoring may change (the wallet can then pay its own gas). Passkeys are bound to a web domain. Contracts cannot be fixed after deployment, only replaced. Testnet may be reset.

**Decided by the owner on 2026-12-25**

| # | Question | Decision |
|---|---|---|
| Q1 | Escrow vault instead of direct payments, C1 to C7 | Yes, on condition of the cross-check in section 2 |
| Q2 | Scope of M4 | Local tests and Arc Testnet. Every deployment and every transaction is approved separately |
| Q3 | Recovery before the first deposit | Mandatory, and checked (4.4) |
| Q4 | Supplier may propose a cancellation | Yes, under the state machine; it can never move money by itself (T12) |
| Q5 | Resolver | An independent testnet wallet, 7 days |
| Q6 | Limits | 2 per order, 4 per day, 8 per 30 days, 4 reserved |
| Q8 | Contract tests in CI; Arc Foundry | Yes; Arc Foundry after checking the official documentation (install page and v0.8.0-4 with SHA-256 read on 2026-12-25; checked again before installing) |

**Still open**

| # | Question | Recommendation |
|---|---|---|
| Q7 | Final production domain. A passkey works on one domain only | The owner confirms it separately. Gate A does not need it; the first real wallet of gate B does |
| N1 | A dispute with no decision and no agreement locks money without end (case 17a). ADR-001 D3 and D7 forbid an automatic transfer | Keep ADR-001 for testnet: at most 4 test USDC, visibly "unresolved". It must be solved before any other use. The alternative, an automatic refund to the buyer after for example 60 days, would reward a buyer who simply waits |
| N2 | Two bounds on deadlines: 1 hour apart, 90 days at most (4.1) | Yes. **Confirmed by the owner on 2026-12-25** |
| N3 | The four limits as ceilings fixed at deployment (4.2) | Yes. Raising them later then needs a new vault. **Confirmed by the owner on 2026-12-25:** 2 per order, 4 per day, 8 in 30 days, 4 locked |
| N4 | Who holds the resolver's wallet | Someone other than the owner. If the owner holds it, the evidence must say "not independent". **Confirmed by the owner on 2026-12-25:** a testnet wallet independent of merchant, supplier and executor |
