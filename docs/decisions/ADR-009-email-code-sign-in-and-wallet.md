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
- After five tries in 10 minutes no more are taken, also not the right answer; at most 50 tries a day for one address, and 30 in 10 minutes from one client. Tries are counted in the database before the code is looked at. At most 5 codes are sent in 10 minutes for one address, and 20 to one client.
- **Known devices are counted by themselves** (section 2.1), so that a stranger who only knows the address cannot lock its owner out.
- Auth.js still compares the code and makes the session. Its own address for that, `/api/auth/callback/email`, answers 404 from outside, because a guess there would not be counted.
- The email holds a code and no link, so a mail scanner cannot use it up.
- Sending through Gmail was added at the owner's wish: it needs no domain. The server is fixed (`smtp.gmail.com`, encrypted), and the app password can send as that account and read its mail, so it is a secret of the web app only.
- Passkey sign-in is removed. The table `Authenticator` stays, unused, because migrations only add.

### 2.1 Device cookie (added 2026-12-31)

Counters per address alone let anybody who knows an address use up its 50 tries, or its 5 codes, and keep the owner out for up to a day.

- After every successful sign-in, by code or with Google, the browser gets the cookie `stockai_device`: a random device id, an end date (90 days, renewed at each sign-in) and an HMAC over both and the address. The key is derived from `AUTH_SECRET` (HKDF) and used for nothing else. `httpOnly`, `SameSite=Lax`, `Secure` on https. The address is not in it.
- It signs nobody in. It only decides which counters are used. A genuine cookie in date, made for the address being signed in to: the device's own counters, with the same limits (5 in 10 minutes, 50 a day, 5 codes in 10 minutes). Anything else (none, forged, expired, of another address): the counters of the address, shared by all strangers, as before. The limits per client apply to both.
- A known device keeps its id when it signs in again, so signing in does not restart its count of the day, and its success does not reset the strangers' count. Strangers get no more guesses than before.
- When the shared counters are used up, a stranger is refused and the code stays: it may be the one the owner is about to type. When a known device uses up its own tries, the code is void.
- Requests for codes are counted **before** Auth.js stores a new code (its `signIn` callback). Counting them while sending was too late: a refused request had already replaced the code of the owner.

What remains:

- **A new device can still be shut out for a while.** A browser that never signed in to the address, whose cookie was deleted or is older than 90 days, or a private window, shares the strangers' counters: up to 10 minutes, or up to 24 hours once the 50 tries of the day are gone. The way in is then a known device, or Google for an account that already signs in with it.
- An address has one valid code at a time. Until the shared limit is reached, a stranger can ask for up to 5 codes in 10 minutes, and each replaces the one before. The newest one in the mailbox always works.
- One browser is known for one address: the last one that signed in there.
- Changing `AUTH_SECRET` makes every device a stranger again.

### 2.2 Google for an address that is already known (added 2027-01-01)

One address is one account. Until now Google was refused whenever the address was known, so whoever had signed in with a code first, or had been typed into a store's member list by anybody, could not use Google.

A Google account that is linked already comes in. Otherwise Google must say that it checked the address (`email_verified`), and then:

| The address here | Google comes in |
|---|---|
| unknown | yes, a new account |
| known, but nobody ever signed in with it | yes, that account |
| used with a code before | only if Google runs the address: `@gmail.com`, or a Workspace domain (claim `hd`) |
| linked to another Google account | no |

Where the answer is no, the page says to use the code: whoever holds the mailbox has that way in. Google checked an address it does not run only once, so it is not believed about who holds it today. The check is `auth/google.ts`, asked by the `signIn` callback before Auth.js links anything.

### 2.3 Joining a store (added 2027-01-01)

Typing an email address used to make an account for it, put it into the store at once, and show the person's name. Now it makes an **invitation** (`store_invitations`): 14 days, one open per store and address, cancelled by the owner, accepted or declined by the person after signing in with exactly that address. The owner learns only what they typed. At most 20 invitations a day per person. Somebody who belonged to the store before and was turned off is turned on again without a new question. StockAI sends no message about it.

Members of before this change stay members.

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
