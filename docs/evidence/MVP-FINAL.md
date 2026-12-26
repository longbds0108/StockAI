# StockAI MVP: final report

- Date: 2026-12-25, brought up to date on 2026-12-26 for the sign-in and wallet by email code, section 4.1 (Asia/Ho_Chi_Minh)
- Code: branch `feat/p0-completion`, on top of `a15fb77`. The owner approved the commit and the push of this branch on 2026-12-25. **Not merged into `main`; the web app and the workers are not deployed.** Production still runs `a15fb77`.
- Network for payments: Arc Testnet (chain 5042002), test USDC only
- **The main flow has run once on Arc Testnet with real transactions**, on 2026-12-26, with test USDC and SYNTHETIC goods (section 4.2). The app ran on the owner's computer, not on the public site
- Requirement by requirement: [P0 traceability](P0-traceability.md). Limits: [known limitations](../known-limitations.md)

## 1. Result in short

The code of the MVP is complete and works from the invoice to the payment of the supplier, in one run of 28 steps in a browser, on a local chain with the real contracts. On Arc Testnet a real order was authorized, locked, shipped, received and paid, and a second one was divided by the resolver after a dispute. It is **not finished as a product**: some bad cases were not tried on Arc Testnet, production runs the older version, and there was no audit and no pilot (section 8).

| Definition of done | State |
|---|---|
| All P0 features built and tested on this computer | Yes, except the parts named in P0 traceability |
| USDC is the only currency for new business; old amounts untouched | Yes |
| Golden flow on a local chain | Yes |
| Contract with Arc's own USDC | Read-only simulation passed; factory deployed on 2026-12-25 |
| Golden flow on Arc Testnet with real transactions | **From the vault to the payment: yes** (section 4.2). Invoice and forecast before it were run on the local chain only |
| Real Circle executor, real owner wallet by email code | Yes, both signed real transactions |
| Independent audit | **No** |
| Pilot with stores | **No** |

## 2. What was built in this stage

| Part | Behaviour |
|---|---|
| USDC only | No currency choice, exchange rate or conversion. A quote or invoice in another currency is refused or entered again by a person in USDC. Older amounts keep their number and currency ([ADR-008](../decisions/ADR-008-usdc-only.md)) |
| Forecast | Owner's minimum and maximum, quality score with the specified weights, configurable age of a count |
| Purchasing | Budget with open orders and reserve; quotes read from a message or photo; score with its parts; order proposals from the forecast; revision of an order after a supplier's request; sign-in of the last 12 hours for decisions about money |
| Contracts | `MerchantVaultFactory`, `MerchantVault`: limits, supplier list, freeze, escrow, refusal, refund, cancellation, dispute, resolver, settlement ([ADR-006](../decisions/ADR-006-m4-escrow-vault.md)) |
| Sign-in | Two ways: a six-digit code by email, and Google ([ADR-009](../decisions/ADR-009-email-code-sign-in-and-wallet.md)) |
| Owner's wallet | Circle User-Controlled Wallet, opened with a code Circle sends to the account's email; a review before every confirmation. It pays its own network fees |
| Payment worker | A separate service. Funds only what the owner authorized, with an amount and a supplier fixed on the chain; reads the chain; compares it with the database; one failing vault does not stop the others |
| Supplier, resolver | Wallet proven by a signature through a one-time link; confirm, decline, ship, cancel, bring an overdue order before the resolver. The resolver sees one case and divides one amount |
| Assistant | Explains and shows the order proposals the app calculated. It holds no tool that writes, signs or pays |
| Store data | Export by the owner. Deletion by the operator, with a backup, refused while the vault holds money |
| Demo and evidence | "USDC Demo Store" (SYNTHETIC); `pnpm proof` writes the evidence file from the chain itself |

## 3. Not done

- Everything in section 1 marked **No**.
- Lots and expiry dates (P1 in the specification).
- Barcode scanning with the camera of a real phone was never tried.
- Signed-in pages on production were never checked by the developer; the checklist is in the [M3.2 evidence](M3.2-hardening.md), section 9.
- The specification was brought in line with USDC on the owner's computer. It is not in this repository.

## 4. Test results

All on one Mac (Apple, 8 GB), PostgreSQL 16, Node 24 (production uses 22), Foundry 1.8.4, on the code described above.

| Check | Passed | Failed | Skipped |
|---|---|---|---|
| Lint, type check (9 packages), production build (web, worker, payment worker) | all | 0 | 0 |
| Web services and API, on a real PostgreSQL | 417 | 0 | 2 |
| Other packages (shared 33, db 6, domain 82, chain 10, forecast 65, payment worker 17, documents 21, worker 10) | 244 | 0 | 0 |
| Contracts, Foundry: unit, fuzz (10,000 runs), invariant (256 runs of 500 steps) | 44 | 0 | 0 |
| Browser, desktop and mobile, 52 tests | 51 | 0 | 1 |
| Browser with a local chain and the real contracts: golden flow of 28 steps (desktop), negative flows (mobile) | 2 | 0 | 0 |
| Migration drill: backup, restore, apply, roll back, apply again | 11 | 0 | 0 |
| Guard scripts of the production database, on temporary servers | 30 + 30 | 0 | 0 |
| Worker failure drills: `kill -9`, SIGTERM, database and storage outage, two workers | 13 | 0 | 0 |
| Whole vault with Arc's own USDC, read-only `eth_call` on Arc Testnet | 1 | 0 | 0 |
| `pnpm audit --prod` | | 4 high, 1 low | |

- The skipped browser test is the passkey sign-in on mobile, which runs on desktop only.
- An earlier full browser run on the same day had one failure, a connection reset between the test and the development server. The test passed when repeated, and the full run in the table, made after the last change to the pages, had none.
- The contract tests, the migration drill, the guard scripts and the simulation were run before the last small changes to pages and demo data, which do not touch them.

**On GitHub Actions**, commit `2bd0fe3`, [run 51804000038](https://github.com/longbds0108/StockAI/actions/runs/51804000038): the main job (lint, types, tests, drills, build, both browser runs), the contracts with Slither, and the images of both workers passed. The secret scan failed on a false alarm: a made-up UUID in a test of the payment worker. The test now makes a random one. The scanner's rules were not changed and nothing is ignored, so a scan of the whole history still names that line of `2bd0fe3`; a squash merge keeps it out of `main`.

Not run on this computer: the Docker images of the two workers (no Docker on this computer: the same build steps were run in a folder holding exactly the files of the image context; CI builds both images), gitleaks (runs in CI; a search for every value of the local `.env` and for known key formats in all files that could be committed found nothing secret), and Slither again (contracts unchanged since its last run: 0 High, 4 Medium judged intended or false, 13 Low, see the [threat model](../security/M4-threat-model.md)).

**Existing tests that changed.** The browser and web tests of M0 to M3 entered amounts in dong and chose a currency. They now enter USDC. The checks themselves stayed: no assertion was loosened to make a test pass. Six findings of this round were defects in the product and were fixed there:

- An order that had never been authorized showed "authorize again".
- A supplier had no way to go on when the buyer stayed silent after the delivery. The contract allowed it, the page did not.
- `.dockerignore` left the payment worker out of its own image: Railway could not have built it.
- The Railway plan left the daily stock check out of the worker's jobs, so it would never have run.
- A suggested order said its cost was unknown although the cost from a quote stood right above.
- The tabs of the Finance page ran into each other on a phone.

**One check was corrected.** The backup drill compared rows as text and failed when a removed column came back as the last one. It now compares every value with its column's name. It also covers the newest migration.

### 4.1 After the change to email codes, 2026-12-26

Passkeys were removed from the sign-in and from the wallet at the owner's wish. Same computer. Circle is **simulated** in every test: its server API over HTTP, and its window in the browser, which the real SDK opens at its real address.

| Check | Passed | Failed | Skipped |
|---|---|---|---|
| Lint, type check | all | 0 | 0 |
| Web services and API | 412 | 0 | 2 |
| Other packages (shared 33, db 6, domain 82, chain 10, forecast 65, payment worker 17, documents 21, worker 10) | 244 | 0 | 0 |
| Contracts, Foundry | 44 | 0 | 0 |
| Browser with a local chain: golden flow (desktop), negative flows (mobile) | 2 | 0 | 0 |
| Browser: sign-in and first store, desktop and mobile, global store | 18 | 0 | 0 |
| Migration drill, now with the new migration | 13 | 0 | 0 |
| Guard scripts of the production database | 30 + 30 | 0 | 0 |

- Web tests went from 417 to 412: the tests of passkeys, of recovery words and of the bundler went with those features; tests of the codes, the Circle session, two-step deposits and the lookup of a transaction came in.
- In the first run the test that counts the sign-in buttons failed twice, because it also counted a button of the development server. The count was corrected and the test passed on both screens.
- The other browser tests use the new sign-in too. They run on GitHub Actions, not here.
- Found by the new browser test and fixed: closing Circle's window within a third of a second left the page waiting for ever.
- Not tried at that time: a real code from Circle, a real mail server, a real confirmation. All three were used in section 4.2.

### 4.2 On Arc Testnet, 2026-12-26

Real transactions on the public test network, with test USDC, sent from the app on the owner's computer (commit `0aa2e51`) after the owner's approval. The goods and the supplier are SYNTHETIC. The figures below were read from the network, not from the app: [arc-proof.json](arc-proof.json), written by `pnpm proof`, holds 16 events of 2 orders at block 79382364. All 17 transactions (the 15 of that file, the deployment and the approval before the deposit) were then compared with the public explorer: each one is there, succeeded, and is in the same block.

| Step | Signed by | Transaction |
|---|---|---|
| Vault created from the factory | Owner's Circle wallet | [`0xa038d5…48e3`](https://explorer.testnet.arc.io/tx/0xa038d5fa4803d0ac4ce60f234c5431c62904f75c2f1f0cb58586d09de51f48e3) |
| Limits 2, 4, 8 and 4 USDC | Owner | [`0x65edf6…eeef`](https://explorer.testnet.arc.io/tx/0x65edf635c1443b8915f1b5569481b251d49ea2fda5e89cadb9a00c1ed461eeef) |
| Deposit of 15 USDC, after an approval of exactly that amount | Owner | [`0xfe459d…1d18`](https://explorer.testnet.arc.io/tx/0xfe459d261928f9308f377235501514888d19e98e4f696f2f75d558b6e5661d18), [`0xae927a…d996`](https://explorer.testnet.arc.io/tx/0xae927ad0e223efac18ec68ac2ea6ce1601b13ea0b24aca99a3ca9b53515dd996) |
| Supplier's wallet allowed, after the supplier signed a message | Owner | [`0xc46a25…b40a`](https://explorer.testnet.arc.io/tx/0xc46a259cfd1509c43a8b263b07a93c1ed452faf30d4d3538e027f8c84100b40a) |
| Order A, 0.25 USDC: authorized | Owner | [`0xaf4d73…fda8`](https://explorer.testnet.arc.io/tx/0xaf4d7326d94c26328a8e6e553aa35e744ea561160a607634d475639875aefda8) |
| Order A: locked, once, without a person | Executor (Circle) | [`0x14df23…2e48`](https://explorer.testnet.arc.io/tx/0x14df2381f810acaa506ca32aac53aff335851fb2a457d04349a7817243df2e48) |
| Order A: confirmed, shipped | Supplier's own wallet | [`0x2465f6…6f18`](https://explorer.testnet.arc.io/tx/0x2465f6e1503967e1e6d54b41f32a63acf01b711436182d7a86fae5f6d29f6f18), [`0x556362…6cbd`](https://explorer.testnet.arc.io/tx/0x5563627516472ad5eba8611b27286895e4db0d8e6aa014c6463615837c966cbd) |
| Order A: goods received, 0.25 USDC paid to the supplier | Owner | [`0xb74e7b…66b9`](https://explorer.testnet.arc.io/tx/0xb74e7bcfc35da0acfa39d3b9d9bb3d0f6fd25053e69c268294bbd6fed2c066b9) |
| Order B, 0.50 USDC: authorized, locked | Owner, executor | [`0x621ae7…6299`](https://explorer.testnet.arc.io/tx/0x621ae7a7e5f55387b37210e9c79dd7c2103f3bb83a711f9742cc1c5a7c926299), [`0x9583c7…deba`](https://explorer.testnet.arc.io/tx/0x9583c7731ceead9fe073bc86724b3f9e305652fdd2a0fc13b647393198d6deba) |
| Order B: confirmed, shipped | Supplier | [`0xe78059…3c93`](https://explorer.testnet.arc.io/tx/0xe78059192f32ff36ef6516ab345e3b57996e508c294ca4a259e9bc231e323c93), [`0xa90aec…4f8d`](https://explorer.testnet.arc.io/tx/0xa90aecb5d11f7dc7986192d2dbbad6c74aef128f0ffc9042c514a1fb39b04f8d) |
| Order B: dispute, then 0.25 to the supplier and 0.25 back into the vault | Owner, resolver | [`0x658910…d742`](https://explorer.testnet.arc.io/tx/0x658910766bf88a50e3be8bfdd75718fd0a1bc60e8906b695448ac62e7213d742), [`0x9da89f…b799`](https://explorer.testnet.arc.io/tx/0x9da89f7b5d38d88c971aedfb7851086499be50144abb84017812add8046cb799) |

- An order of 2.25 USDC, above the limit of 2, was refused by the app both times. Nothing was signed or sent.
- The vault holds 14.50 USDC and nothing is locked. It adds up: 15 − 0.25 − 0.25.
- **Different from the plan:** the deposit was 15 USDC, not 10, and order A was 0.25 USDC, not 1. For order B the receipt was recorded as 2 of 2 by mistake while the dispute says 1 of 2, so the stock of this demo store is one bottle too high.
- **Not tried on Arc Testnet:** refusal by the supplier, frozen vault, withdrawal, comparison with the chain, refund after a missed deadline, a mutual cancellation, a payment to a supplier who is not allowed. These passed on the local chain or in the contract tests only.

**Found by this run and fixed afterwards:**

- When Circle had no mail server set up, the app said "try again later". It now says that the email settings in Circle Console are not finished.
- The link for the resolver was offered before the dispute was on the chain, where it leads nowhere. The Disputes page now asks for that step first, and the order says so too.
- "Accept the goods and pay" stayed possible while a dispute was written down in the app but not yet on the chain. The server now refuses it (`DISPUTE_OPEN`): when the payment is prepared, before Circle is asked, and before its window opens. The owner puts the dispute on the chain or marks it as handled first. Once the dispute is on the chain, the contract itself refuses the payment (`InvalidState`), whatever the app does; that was so before and the contract did not change.
- The page of a product always said "no stock figure" and "no suggestions". It now shows both.
- The form for a new order did not show the total. On a phone the quantity and several totals were out of sight.
- Texts that still spoke of dong, of three ways to sign in and of earlier milestones.
- `pnpm proof` stopped when the public network limited the number of requests.

**Checks after these fixes**, on the same computer, before the commit that holds them:

| Check | Passed | Failed | Skipped |
|---|---|---|---|
| Lint, type check, production build of the web app | all | 0 | 0 |
| Web services and API | 417 | 0 | 2 |
| Other packages (shared 33, db 6, domain 82, chain 10, forecast 65, payment worker 18, documents 21, worker 10) | 245 | 0 | 0 |
| Browser: stock, forecast, purchasing, finished P0 parts (desktop and mobile), global store | 24 | 0 | 0 |
| Browser with a local chain: golden flow (desktop), negative flows (mobile) | 2 | 0 | 0 |

After the last fix, the server's refusal during a dispute, only what it touches was run again: lint, type check, payments on a local chain (15 passed), texts and wallet (45 passed), and the contract's tests of its states (10 passed). The other contract tests were not repeated, the contracts did not change. The browser tests run on GitHub Actions.

## 5. Architecture

```
Browser ── Vercel: web app and API ── Neon PostgreSQL (data, ledger, outbox)
   │              │                        │                 │
   │ email code   │ documents              │                 │
   ▼              ▼                        ▼                 ▼
Circle User-     Cloudflare R2       Railway: worker    Railway: payment worker
Controlled Wallet                    OCR, forecast,     fundOrder only; reads the chain
   │                                 daily stock check  │ Circle Developer-Controlled Wallet (executor)
   └──────────────► Arc Testnet: MerchantVault ◄────────┘
Supplier and resolver: their own browser wallet, through a private link ──► MerchantVault
```

- The database never decides that something is paid. A payment state changes only after the transaction, its sender, its target and its events were read from the chain and match what was asked.
- Three database roles: web, worker, payment worker. None may change history. The payment worker cannot read users, products or documents.

## 6. Deployment

| Piece | State |
|---|---|
| Vercel, Neon, R2, Railway worker | Live at `a15fb77`, without this stage |
| Migrations `20261226090000`, `20261226120000`, `20261226150000` | Applied and rolled back in rehearsals. Not on Neon. They only add; no amount is rewritten |
| Railway `payment-worker` | Prepared in `.railway/railway.ts`. Not created |
| `MerchantVaultFactory` | [`0x0bd45A90a94d8D5B68cccc637E07D739571Cb2c1`](https://explorer.testnet.arc.io/address/0x0bd45A90a94d8D5B68cccc637E07D739571Cb2c1), commit `4628be1`. Read back from the chain: the code is that of the build, ceilings 2, 4, 8 and 4 USDC. [Record](../../contracts/deployments/arc-testnet.json) |
| `MerchantVault` | One, for the demo store: [`0x997B26BF6b4aD47b0ad6ead8117009139b8b1b2E`](https://explorer.testnet.arc.io/address/0x997B26BF6b4aD47b0ad6ead8117009139b8b1b2E). Each store makes its own from the factory |
| Testnet transactions | Deployment: [`0xb8299589…beb835`](https://explorer.testnet.arc.io/tx/0xb829958945e9d274513ca1229910be43496d3e9a1d933436388abeac38beb835), block 79216054, fee 0.469821 test USDC. Sent by the owner. The others: section 4.2 |

## 7. Files

- New: `contracts/`, `packages/chain/`, `apps/payment-worker/`, `apps/web/e2e/arc/`, `apps/web/scripts/seed-demo.ts`, the services and pages for vault, escrow, supplier wallet, resolver, budget, proposals and export, `packages/db/prisma/roles-payments.sql`, the scripts `setup-payments.sh` and `delete-store.sh`, ADR-006 to ADR-009, the threat model, the known limitations, the pilot report template.
- Changed: most pages that show or enter an amount, the forecast engine, the tests of M0 to M3, CI, the deployment guide, the README, AGENTS.md.
- Removed: exchange rates (`lib/server/fx`), `Converted.tsx`, `ModuleUnavailable.tsx`, the old demo data in dong.

## 8. What only the owner can do

In this order. Every step, with the demo script: [go-live guide in Vietnamese](../go-live-arc-testnet.md). Background: [deployment guide](../deployment.md#5-arc-testnet-payments).

1. Done on 2026-12-25: the **commit** and the **push of the branch** were approved.
2. Done on 2026-12-25: the ceilings (2 USDC an order, 4 a day, 8 in 30 days, 4 locked), the time limits (1 hour to 90 days) and an independent resolver were confirmed. Also accepted, for testnet only: a dispute without a decision stays locked. Testnet domain for now: `stockai-bay.vercel.app`.
3. Done by 2026-12-26: wallets, test USDC, Circle Console, the simulated deployment.
4. Done on 2026-12-25: the **contract deployment**, sent by the owner.
5. Main flow and dispute done on 2026-12-26, each step approved by the owner. **Still to try on Arc Testnet**, put off by the owner: refusal by the supplier, a frozen vault, a withdrawal, the comparison with the chain.
6. Approve the **Neon migration** (first on a branch) and the merge to `main`, which deploys production with payments off.
7. Approve the settings of Railway and Vercel, which turn testnet payments on for the public site.

## 9. Remaining risks

| Risk | What reduces it |
|---|---|
| The contract was written, tested and reviewed by the same author | Test money and ceilings of a few USDC. An independent audit before anything else |
| Circle's real services may answer differently from the simulation | An unclear answer never leads to a second payment: the operation waits for review, and the chain decides |
| Arc's USDC may block an address | Known limitation; the resolver can send the money back |
| Whoever controls the owner's mailbox controls the sign-in and the wallet | Test money only, ceilings in the contract, two-step verification on the mailbox. Real money needs a second factor |
| 3 high warnings in dependencies (`ws`, `effect`, `mysql2`) | None reachable in StockAI as built: [backlog](../backlog.md#dependency-warnings) |
| Neon's free plan may not cover a second worker that polls all day | [Cost control](../deployment.md#10-cost-control) |

## 10. Running it

- Every day: `/api/health/ready`, the Treasury page (payment worker seen, no difference with the chain), the Railway logs.
- A problem with a payment: [deployment guide, "When something is wrong"](../deployment.md#5-arc-testnet-payments).
- After a release: `check-production.sh`, then the signed-in checklist.
