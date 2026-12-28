# ADR-010: The owner decides the spending limits, without fixed ceilings

- Date: 2026-12-28. Asked for by the owner: a store that buys more must not be stopped by a fixed number.
- Changes: ADR-006 section 4.2 and answer N3 (ceilings of 2, 4, 8 and 4 USDC fixed at deployment).
- Status: released on 2026-12-28. The owner deployed the factory `0x51fbe2066000e286da7c28e3b0762c1b723d89e9` (block
  79645568, `contracts/deployments/arc-testnet.json`); the web app and the payment worker use it. No vault has been
  created from it yet.

## Decision

- The contracts do not change. `MerchantVaultFactory` gets other arguments: every ceiling is 999,999,999 USDC, the
  largest amount the app can enter. In practice there is none.
- The owner's four limits stay: per order, per day, per 30 days, locked at once. A new vault still starts at 0 and pays
  nothing until the owner has set and signed them. The app fills in the money in the vault as a start.
- Still Arc Testnet and test USDC only.

## What gets weaker

| | Before | Now |
|---|---|---|
| Somebody controls the owner's mailbox and raises the limits | At most 2 USDC an order, 8 in 30 days | Whatever is in the vault. They could already withdraw the free balance to the owner's wallet and use it from there (ADR-006, 4.3) |
| A fault in the app or the contract | Small sums | As large as the owner's own limits and deposit |

The contracts have not been audited by an independent party. That matters more with larger sums, also as a reason to
keep to the testnet.

## Vaults that exist

A ceiling is part of a vault and cannot be changed. Vaults of the first factory keep theirs and go on working: the
payment worker checks each vault against the factory that made it, and accepts only the present one and those listed
in `EARLIER_FACTORIES`. The app reads the ceilings of each vault from the chain and shows them only where they exist.

## Order of the release

1. Deploy the web app and the payment worker with this change. They work with the old factory too.
2. Deploy the factory (`contracts/scripts/deploy-testnet.sh`), one transaction.
3. Set `ARC_FACTORY_ADDRESS` in Vercel and in Railway (`payment-worker`), then redeploy both. New vaults come from the
   new factory from then on.

Going back: set the old address again. Vaults of the new factory must then be listed in `EARLIER_FACTORIES`.
