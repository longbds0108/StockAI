# Known limitations of the MVP

Date: 2026-12-25. What the product does not do, or does only in part. Maintenance work and smaller limits: [backlog](backlog.md).

## Not proven yet

- **Only part of the payment flow has run on Arc Testnet.** One order was paid and one was divided after a dispute, on 2026-12-26 ([evidence](evidence/MVP-FINAL.md#42-on-arc-testnet-2026-12-26)). Refusal, freeze, withdrawal, refunds and cancellation were tested only on a chain on one computer, with Circle's services simulated.
- **Arc's own USDC** has been used in the steps named above. Test chains use a stand-in, because USDC on Arc is also the network's coin and moves through code of its nodes.
- **Real email wallets** were tried by one person, with one mail server (Gmail).
- **No independent audit.** The contract has had unit, fuzz and invariant tests, static analysis and a written threat model, all by its authors.
- **No pilot.** No store has used it; no saving of time or stock is claimed.

## Payments

| Limit | Meaning |
|---|---|
| Test USDC only | Not money. There is no setting for a real network |
| Vaults of the first factory have fixed ceilings: 2 USDC an order, 4 a day, 8 in 30 days, 4 locked | Part of the contract. Vaults of the next factory have none ([ADR-010](decisions/ADR-010-limits-set-by-the-owner.md)) |
| The limit "30 days" is a fixed window counted from 1970, not a calendar month and not rolling | Around the change of window, two windows' worth can be spent close together |
| The resolver can divide the money of a disputed order as they see fit | They cannot take it. The owner has to choose somebody whom both sides trust. If they do not act within 7 days, buyer and supplier can still settle together, and the vault never decides by itself |
| A supplier cannot open a dispute from the page while the buyer still has time to check the goods | They can propose to cancel. Once that time is over, the page offers to bring the order before the resolver |
| A dispute that is only written down in the app is not known to the contract | The server refuses to pay in full until the dispute is on the chain or marked as handled. From the moment it is on the chain, the contract refuses by itself |
| The resolver's page needs a dispute that the buyer wrote down in the app | If the buyer does nothing at all, the resolver sees the case on the chain only, and has to decide with a tool of their own |
| USDC can block an address | A blocked supplier cannot be paid: the release fails and the money stays locked until the resolver sends it back. A blocked vault or owner would be stuck |
| An address, an amount and a code for each order are public for ever | Names, products and prices are not written to the chain |
| Whoever reads the owner's mailbox can sign in and open the wallet | One door for both ([ADR-009](decisions/ADR-009-email-code-sign-in-and-wallet.md)). Use two-step verification on the mailbox. Test money only |
| Losing the mailbox for good loses the wallet | Nobody at StockAI can restore it |
| The owner's wallet pays its own network fees | It needs some test USDC besides the deposit |
| The supplier needs a browser wallet with a little test USDC for fees | To confirm or ship on the chain. Confirming an order without a vault needs nothing |

## Stock, forecast, documents

- Printed invoices are read; handwriting is not reliable. Every reading is a draft that a person confirms.
- Without enough sales history, a forecast rests on the owner's own estimate and says so.
- Lots, expiry dates, several branches and a POS connection are not part of the MVP.
- The photos a resolver may need stay inside the store; the resolver sees the written evidence and its codes.

## Data

- Amounts from before the USDC change keep their own currency. They are shown as older records and never added to USDC.
- A store is deleted by the operator on request, with a tool that makes a backup first. Older backups still hold it until they expire.
- The export is one JSON file without photos.
- The assistant sends the question and the needed figures to DeepSeek. It can be switched off.
