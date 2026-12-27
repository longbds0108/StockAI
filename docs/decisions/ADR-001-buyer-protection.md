# ADR-001: Buyer Protection (escrow, refund, dispute) for the Arc Testnet demo

- Status: accepted by the owner, 2026-12-24
- Amends: `StockAI_MVP_Technical_Specification.md` §6.2, §8.2–§8.5, §10, §11
- Scope: Arc Testnet only (chain 5042002). Test USDC only. No mainnet.

## Context

On 2026-12-24 a gap analysis was run against the code at commit `f3dd05c`. It found that only M0 is built, plus sign-in and the passkey owner wallet.
No escrow, refund, dispute, supplier, purchase-order or contract code exists yet, so nothing has to be migrated.
The spec's §8 already covers most of Buyer Protection. This ADR records the owner's decisions where the request goes beyond the spec.

## Decisions

### D1. Roadmap order is kept

Build M1 → M2 → M3 → M4 → M5 → M6 → M7 in order. Do not build contracts ahead of the off-chain procurement flow.
Buyer Protection lands in these milestones:

- Off-chain parts:
  - M3: supplier confirmation, receipts and proof records, delivery deadline, the dispute case file and supplier trust data.
  - M2/M3: the trust score.
- On-chain parts in M4.
- Circle executor and indexer in M5.

Modules that need no blockchain continue even while Circle credentials are missing.

### D2. Contract architecture stays `MerchantVaultFactory` + `MerchantVault`

- No proxy and no upgrades.
- No admin sweep.
- No admin role that can release funds, refund, or replace the resolver.
- Owner and resolver are immutable per vault.
- Owner: Circle Modular Wallet (passkey MSCA). The vault's `owner` is the smart-account address; owner actions are user operations.
- Executor: Circle Developer-Controlled Wallet (EOA). It can only call `fundOrder`.

### D3. Order state machine (supersedes the enum in spec §8.2)

> Note, 2026-12-25 ([ADR-006](ADR-006-m4-escrow-vault.md) C10 and section 4.1): the supplier may propose a cancellation as well as the owner. Only the other side can accept it, and the money goes to the vault's free balance only. The state list of ADR-006 4.1 is the one that is built.

```text
None ─authorize(owner)→ Authorized ─fund(executor, policy re-checked)→ Funded
Authorized ─revoke(owner) or authExpiry passed→ Revoked            (no funds moved)
Funded ─confirm(supplier, before confirmDeadline)→ Confirmed
Funded ─reject(supplier)→ Refunded                                  (amount → buyer freeBalance)
Funded ─confirmDeadline passed, unconfirmed (anyone)→ Refunded
Confirmed ─markShipped(supplier, proofHash, before shipDeadline)→ Shipped
Confirmed ─shipDeadline passed, unshipped (anyone)→ Refunded
Shipped ─acceptReceipt(owner, before inspectionDeadline)→ Settled  (amount → fixed supplier)
Funded|Confirmed|Shipped ─mutual cancel (owner proposes, supplier accepts)→ Refunded
Confirmed|Shipped ─openDispute(owner or supplier, evidenceHash)→ Disputed
Shipped ─inspectionDeadline passed (anyone)→ Disputed               (never auto-release)
Disputed ─resolve(resolver, supplierAmount)→ Settled | Refunded | PartiallySettled
Disputed ─resolverDeadline passed, mutual settlement (owner proposes, supplier accepts)→ same outcomes
Disputed with no resolver decision and no agreement → stays Disputed, shown as "unresolved"; no transfer
```

Terminal states are `Revoked`, `Refunded`, `Settled` and `PartiallySettled`. An order reaches a terminal state at most once. Order ids are never reused.

### D4. Deadlines

| Deadline | Where | Effect |
|---|---|---|
| `authExpiry` | on-chain | executor cannot fund after it |
| `confirmDeadline` | on-chain | unconfirmed funded order becomes refundable by anyone |
| `shipDeadline` | on-chain | confirmed but unshipped order becomes refundable by anyone |
| `inspectionDeadline` (was `receiptDeadline`) | on-chain | after it, the order can only be escalated to a dispute; nothing is auto-released |
| `resolverDeadline` | on-chain, relative to `disputedAt` | after it, mutual settlement by both parties becomes possible |
| delivery deadline | off-chain (DB) | lateness is evidence for a dispute; the contract is not a delivery oracle |

Deadlines must be strictly ordered at authorization: `now < authExpiry ≤ confirmDeadline < shipDeadline < inspectionDeadline`. They cannot change after authorization.

### D5. Partial settlement (dispute outcome only)

`resolveDispute(id, supplierAmount, decisionHash)` and the mutual settlement take one number, `supplierAmount`:

- `0 ≤ supplierAmount ≤ order.amount`.
- `supplierAmount` is transferred to the order's fixed supplier. `order.amount − supplierAmount` is credited to the buyer's `freeBalance`. These are the only two destinations, and no address parameter exists.
- Outcome:
  - `supplierAmount == amount` → `Settled` (full release).
  - `supplierAmount == 0` → `Refunded` (full refund).
  - Anything else → `PartiallySettled`.
- `locked` decreases by exactly `order.amount`, once.
- Gross spending counters (daily, 30-day) never decrease on refund, so refunded budget cannot be recycled to exceed the policy (spec §8.2 rule kept).

### D6. Two-party actions: two on-chain confirmations

Mutual cancellation and mutual settlement use **two on-chain calls**, not off-chain signatures:

1. The proposer (owner, or the supplier for cancellation) calls `propose…(id, kind, supplierAmount, expiry)`. The contract stores a proposal with a per-order `nonce`.
2. The counterparty calls `accept…(id, nonce, kind, supplierAmount)`. It succeeds only if all of these match the stored proposal: same order, same `nonce`, same terms, not expired, and the order is still in an allowed state.

Each acceptance consumes the nonce. Any state change, a newer proposal, or expiry invalidates older proposals. Binding to chain id and contract address comes from executing on the vault itself, on Arc Testnet.

Off-chain EIP-712 signatures were not chosen for P0. Verifying a passkey smart account needs ERC-1271 support that is not verified for Circle MSCA on Arc yet.

### D7. Resolver

- An independent test EOA, fixed at vault creation. No function can change it.
- It can act only on `Disputed` orders, with the D5 outcome rules.
- `decisionHash` must be nonzero and points to the off-chain decision record.
- If the resolver is unavailable: escalation and notification (M6), then mutual settlement after `resolverDeadline`. Otherwise the dispute stays visibly unresolved. There is no automatic transfer on timeout.

### D8. Proof of delivery

Off-chain records (M3) hold photos, tracking number, delivery receipt, received quantities, timestamps, buyer and supplier confirmations, and later the OTP result.
On-chain, the contract stores only `proofHash` (from `markShipped`) and `evidenceHash` (from `openDispute`).
No proof item is treated as absolute proof of delivery, and none triggers a release.

### D9. OTP delivery confirmation is P1

When built, the OTP must have:

- A short expiry.
- Single use.
- A limited number of wrong attempts.
- Storage as a salted hash only.
- No payment effect; it is evidence only.

### D10. Freeze

`freezeNew` blocks new authorizations and funding only. Confirmation, shipping, receipt acceptance, refunds, disputes, resolution, mutual agreements and free withdrawals keep working while frozen.

### D11. AI

The AI may summarize evidence and explain policy. It holds no key, cannot call the executor or the vault, and its output is never an input to a transfer.
Dispute documents are untrusted input (prompt injection), as with OCR documents.

## Consequences

- Spec §8 events gain:
  - `OrderConfirmed`, `OrderRejected`, `OrderShipped(id, proofHash)`
  - `CancelProposed`, `CancelAccepted`
  - `SettlementProposed`, `DisputeResolved(id, supplierAmount, decisionHash)`
  - `OrderPartiallySettled`
- New errors:
  - `DeadlinePassed`, `DeadlineNotReached`
  - `ProposalMismatch`, `ProposalExpired`
  - `AmountOutOfRange`
- Invariants to test:
  - `token.balanceOf(vault) ≥ free + locked`.
  - Per order, `released + refunded == amount` once terminal and `≤ amount` before.
  - No transfer except to the owner (free withdrawal) or the order's fixed supplier.
  - One terminal transition per order.
  - Gross counters never decrease.
- UI (M3–M5): Order Details shows the total, escrowed, released and refunded amounts, deadlines, delivery status, proofs, a timeline and explorer links. Only actions valid for the state and the viewer's role are shown.
