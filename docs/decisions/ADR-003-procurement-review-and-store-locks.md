# ADR-003: Procurement review state, store locking, and supplier-link claim

- Status: accepted for M3 hardening (2026-12-24, owner request 4dc5). Revisit at M4 if the escrow interface needs a different claim model.
- Amends: `StockAI_MVP_Technical_Specification.md` §6.2 (order states; `NEEDS_REVIEW` is taken from the spec, not invented here; ADR-001 already amended §6.2) and AGENTS.md "Writes go through withIdempotency()" (for the public supplier answer only).
- Amended by: [ADR-004](ADR-004-cloud-infrastructure.md) (link token in the URL fragment, rate limits in PostgreSQL, separate forecast-queue lock).
- Scope: purchase orders, receipts, supplier links, daily sales. No on-chain work.

## Context

M3 review found five gaps: (1) a partly received order had no way to pause for a stock check, so a
short delivery could only be closed or left open; (2) the store lock used a blocking advisory lock
inside a Prisma transaction, which held pool connections while it waited and produced P2028 under load;
(3) the public supplier answer link had no `Idempotency-Key`; (4) an invoice could add stock twice (once
from the OCR invoice, once from the goods receipt); (5) cancel was allowed after goods arrived.

## Decision

1. **Order states.** The status set is the spec's, plus `NEEDS_REVIEW` from the spec. No other state is added.
   - `flag_review`: `PARTIALLY_RECEIVED` → `NEEDS_REVIEW`. Requires `order.cancel` (owner only) and
     `If-Match` version. Receiving is blocked while the order is `NEEDS_REVIEW`.
   - `resume_review`: `NEEDS_REVIEW` → `PARTIALLY_RECEIVED`. Same permission and version check.
   - `close`: allowed from `RECEIVED` and `NEEDS_REVIEW` only. A partly received order is never completed
     automatically; the owner closes it and the unreceived quantity is recorded as short.
   - `cancel`: allowed only before dispatch (`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `SUPPLIER_CONFIRMED`)
     and only when no receipt line exists. `AWAITING_DELIVERY` is no longer a cancel source.
   - `supplier_reject` (`APPROVED` → `REJECTED`) is kept as a supplier-sourced event, so the audit trail
     shows that the supplier refused (not an owner cancel).
   - The spec (§6.2) names only `PARTIALLY_RECEIVED → NEEDS_REVIEW`. The transitions out of `NEEDS_REVIEW`
     (`resume_review`, and `close`) are added here as the only way to leave the state; no state is added.
   - Every transition is a guarded `UPDATE ... WHERE status = from`; a race returns `VERSION_CONFLICT`.
2. **Approval** is bound to order revision and content hash. Any change to a term after reading gives
   `APPROVAL_STALE`. Only roles with approval permission can approve; this is enforced in the service.
3. **Store lock without blocking inside a transaction.** `withStoreLock(storeId, work)` opens a transaction
   per attempt, runs `pg_try_advisory_xact_lock(hashtext(storeId))`, and returns immediately if busy.
   Waiting (5 ms + jitter, growing per attempt) happens outside any transaction. After 4 s it returns
   `BUSY` (HTTP 503, retry after 2 s). A Prisma `P2028` that still escapes maps to the same 503 `BUSY`
   response. Pool size and Prisma timeouts are not changed.
4. **Receipts** are cumulative per order line: `good ≤ ordered − short − received`; `damaged + wrong` and
   `excess` are capped by the same ordered quantity. Over-delivery is recorded as `qty_excess` and is not
   stocked. One business receipt creates at most one movement per product.
5. **Invoice and goods receipt are one stock event.** An OCR invoice linked to an order
   (`purchaseOrderId`) adds no stock at confirmation; its quantities are received through the receipt.
   An unlinked invoice that matches an open order is refused unless the user gives a reason (≥ 10
   characters); with a reason it stocks once. A receipt that covers products already stocked by an
   invoice needs `goodsAlreadyStockedByInvoice = true`, and then the good quantity must equal the invoice
   units exactly. An invoice is used by at most one receipt.
6. **Supplier link claim.** The public answer has no `Idempotency-Key`. Instead: the link row is claimed
   with one conditional update (`SET used_at = now() WHERE used_at IS NULL AND revoked_at IS NULL AND
   expires_at > now()`). The same transaction then checks that the order revision equals the link revision
   and the status is `APPROVED`; if not, it rolls back, including the claim. A second request returns the first
   answer with `replayed: true`. Stale, expired and revoked links return distinct codes
   (`LINK_STALE`, `LINK_EXPIRED`, `LINK_REVOKED`). `GET` never changes state; `viewCount` was removed.
   Rate limit: 60 requests per hour per token hash (in memory in M3; in PostgreSQL and also per address since ADR-004).
   **The end of an answered link** (added 2027-01-01). The supplier follows the order with the same link after the
   answer, so it outlives its own time. It used to do so for ever, could not be revoked, and showed the order as it was
   at that moment, also a later draft. Now an answered link opens the order until 30 days after the delivery deadline,
   and longer only while the vault holds money for that revision. Revoking, or making a new link, closes answered links
   too. Once the order has another revision the link shows nothing of it (`LINK_STALE`); a repeat of the answer still
   returns that answer.
7. **Daily sales** run inside `withStoreLock`; a second entry for the same product and day returns
   `DAILY_SALE_EXISTS`.

## Why

- A blocking advisory lock held a pool connection while waiting. With 60 concurrent requests and a pool of
  10 this produced P2028 (5–37 of 60 per round in one measured run; see `docs/evidence/M3-hardening.md`).
  Try-lock with retry outside the transaction removes the wait from the pool. Raising the timeout would
  only hide the queue.
- The spec's state set has no "paused" state. `NEEDS_REVIEW` is the spec's own name for this case.
- The claim model is simpler than a key store for a link that is single-use by design: a second answer must
  not be accepted anyway, so the database row is the idempotency record.

## Consequences

- DB: enum value `NEEDS_REVIEW`; `receipt_lines.qty_excess`; `receipts.invoice_document_id` (unique per
  store); `extraction_drafts.purchase_order_id`; `supplier_links.view_count` removed.
- Evidence: `delivery_proofs.document_sha256`, `manifest_version`, `proof_hash` (append-only). Evidence
  documents are immutable (trigger); disputes store `evidence_hash`, count and snapshot time at opening.
- M4 interface only (no contract, no transaction): `supplier_wallets` (VERIFIED before use), `order_escrow_terms`
  (append-only, one row per order revision, USDC 6 decimals as `bigint` units, chain 5042002). Once a
  terms row exists, supplier, quote, totals and line product/quantity/price cannot change (trigger).
- UI: order flag and resume buttons; supplier edit and draft-order edit forms (existing layout, no CSS change).

## Limitations

- The supplier-link rate limit is per token and in-memory. It does not limit per IP or across instances.
- A store that is busy for more than 4 s returns 503 `BUSY`; the client must retry.
- Closing an order has no `If-Match` version; it is protected by the status guard only.
- Invoice matching uses normalized supplier names; spelling variants are treated as different suppliers.
  An invoice without a supplier name matches on product overlap only.
- A delivery split across two receipts cannot use `goodsAlreadyStockedByInvoice` (exact quantity required).

## Revisit when

- Concurrent load exceeds the measured range, or P2028/BUSY appears in normal use.
- M4 needs the escrow terms to be signed by the buyer (then the terms row needs an approval record).
