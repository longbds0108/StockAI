# ADR-009: Sign-in and owner's wallet with a code by email

- **Status: accepted, 2026-12-26,** by the owner: passkeys are too hard to use, the wallet is opened with "Email + OTP", and the app has exactly two ways to sign in: **a code by email, and Google**.
- Replaces every passkey decision of [ADR-001](ADR-001-buyer-protection.md) (D2) and [ADR-006](ADR-006-m4-escrow-vault.md) (C12, section 4.4, Q3, Q7). The contracts, the vault, the executor and the limits stay as they are.
- Sources: Circle's documentation and the source of `@circle-fin/w3s-pw-web-sdk` 1.1.12, read on 2026-12-26. Requests with deliberately wrong input were sent to Circle's test API to confirm the paths. No wallet was made and no transaction was sent.

## 1. Two codes, for two different things

| | Sign-in to StockAI | Owner's wallet |
|---|---|---|
| Who sends the code | StockAI (through a Gmail account or Resend; locally, without either, the page shows it) | Circle, through the SMTP server set in Circle Console |
| Where it is typed | StockAI's page | Circle's own window. StockAI never sees it |
| What it opens | The account | The wallet, until the page is closed or reloaded |
| Alternative | Google | None |

Being signed in is not enough to move money: whoever finds an open browser still needs a code from the mailbox.

## 2. Sign-in

- Six digits, valid for 10 minutes, usable once. A new code replaces the earlier one.
- Five wrong tries void the code, also for the right answer; at most 50 tries a day for one address, and 30 in 10 minutes from one client. Tries are counted in the database before the code is looked at.
- Auth.js still compares the code and makes the session. Its own address for that, `/api/auth/callback/email`, answers 404 from outside, because a guess there would not be counted.
- The email holds a code and no link, so a mail scanner cannot use it up.
- Sending through Gmail was added at the owner's wish: it needs no domain. The server is fixed (`smtp.gmail.com`, encrypted), and the app password can send as that account and read its mail, so it is a secret of the web app only.
- Passkey sign-in is removed. The table `Authenticator` stays, unused, because migrations only add.

## 3. The owner's wallet

- Circle **User-Controlled Wallet**, an ordinary account (EOA) on Arc Testnet. One store has one owner wallet; the address never changes, because the vault's owner never changes.
- The email is always the one of the signed-in account. The browser cannot choose another.
- The same email opens the same wallet again, on any device. That replaces the 12 recovery words.
- Circle's session is kept in the memory of the page only: not in the database, a cookie or the browser's storage, and never in a log.
- **One transaction is one call.** A deposit is two confirmations: allow exactly this amount, then deposit it. Replacing a supplier's wallet is two as well.
- **The wallet pays its own network fee**, in test USDC. An action is refused before the confirmation when the balance does not cover it.
- As before, the browser builds each call from the fields on the screen and compares it with the server's before Circle's window opens.
- Circle's answer is a hint. An action is confirmed only when the transaction, its sender, its exact call and its events were read from the chain. If Circle's answer is lost, the transaction is looked up by its event; one transaction can prove one action only.

## 4. Who holds what

| Credential | Web app | Payment worker | OCR worker |
|---|---|---|---|
| `CIRCLE_APP_ID` (public) | yes | no | no |
| `CIRCLE_API_KEY` (testnet key; any other is refused) | **yes, new** | yes | refused |
| `CIRCLE_ENTITY_SECRET` | **refused when hosted** | yes | refused |

The API key alone moves no money. For the owner's wallet it needs a session that a code from the mailbox has opened, and a confirmation in Circle's window. For the executor it needs the entity secret, which stays in the payment worker.

## 5. What this costs

| Risk | Consequence | What reduces it |
|---|---|---|
| Somebody controls the owner's mailbox | They can sign in **and** open the wallet: one door instead of two. They can withdraw the free balance | Two-step verification on the mailbox; test money only; ceilings fixed in the contract; "Freeze" does **not** stop a withdrawal |
| The mailbox is lost for good | The wallet is lost, and with it the vault's free balance | Withdraw before giving up an address. There are no recovery words |
| The owner changes the email of the account | The wallet belongs to the old email | The app has no page for changing it |
| Circle or its mail server is down | No owner action is possible. Nothing is lost | Payments already authorized continue |
| The web server is taken over | It can ask Circle for a code and prepare calls, but not read the code or confirm | The browser's own comparison; a changed **page** could still mislead, as before |

This is accepted for test money. For real money the wallet needs a second factor that is not the mailbox: a new decision.
