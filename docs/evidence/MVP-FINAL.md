# StockAI MVP: final report

- Date: 2026-12-25, brought up to date on 2026-12-26 for the sign-in and wallet by email code, section 4.1 (Asia/Ho_Chi_Minh)
- Code: branch `feat/p0-completion`, on top of `a15fb77`. The owner approved the commit and the push of this branch on 2026-12-25. **Not merged into `main`; the web app and the workers are not deployed.** Production still runs `a15fb77`.
- Network for payments: Arc Testnet (chain 5042002), test USDC only
- **One contract is deployed on Arc Testnet, by one transaction** (section 6). No vault exists and no payment has been made there yet. Every payment in the tests happened on a chain on this computer, with SYNTHETIC data
- Requirement by requirement: [P0 traceability](P0-traceability.md). Limits: [known limitations](../known-limitations.md)

## 1. Result in short

The code of the MVP is complete and works from the invoice to the payment of the supplier, in one run of 28 steps in a browser, on a local chain with the real contracts. The factory is deployed on Arc Testnet and the executor's wallet exists at Circle. It is **not finished as a product on Arc Testnet**: no real order has been paid there yet (section 8).

| Definition of done | State |
|---|---|
| All P0 features built and tested on this computer | Yes, except the parts named in P0 traceability |
| USDC is the only currency for new business; old amounts untouched | Yes |
| Golden flow on a local chain | Yes |
| Contract with Arc's own USDC | Read-only simulation passed; factory deployed on 2026-12-25 |
| Golden flow on Arc Testnet with real transactions | **No** |
| Real Circle executor: wallet exists, no payment yet. Real owner wallet by email code | **No** |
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
- **Not tried:** a real code from Circle, a real mail server, a real confirmation.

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
| `MerchantVault` | **None yet.** Each store makes its own from the factory |
| Testnet transactions | Deployment: [`0xb8299589…beb835`](https://explorer.testnet.arc.io/tx/0xb829958945e9d274513ca1229910be43496d3e9a1d933436388abeac38beb835), block 79216054, fee 0.469821 test USDC. Sent by the owner. **No other** |

## 7. Files

- New: `contracts/`, `packages/chain/`, `apps/payment-worker/`, `apps/web/e2e/arc/`, `apps/web/scripts/seed-demo.ts`, the services and pages for vault, escrow, supplier wallet, resolver, budget, proposals and export, `packages/db/prisma/roles-payments.sql`, the scripts `setup-payments.sh` and `delete-store.sh`, ADR-006 to ADR-009, the threat model, the known limitations, the pilot report template.
- Changed: most pages that show or enter an amount, the forecast engine, the tests of M0 to M3, CI, the deployment guide, the README, AGENTS.md.
- Removed: exchange rates (`lib/server/fx`), `Converted.tsx`, `ModuleUnavailable.tsx`, the old demo data in dong.

## 8. What only the owner can do

In this order. Every step, with the demo script: [go-live guide in Vietnamese](../go-live-arc-testnet.md). Background: [deployment guide](../deployment.md#5-arc-testnet-payments).

1. Done on 2026-12-25: the **commit** and the **push of the branch** were approved.
2. Done on 2026-12-25: the ceilings (2 USDC an order, 4 a day, 8 in 30 days, 4 locked), the time limits (1 hour to 90 days) and an independent resolver were confirmed. Also accepted, for testnet only: a dispute without a decision stays locked. Testnet domain for now: `stockai-bay.vercel.app`.
3. Prepare: wallets, test USDC, Circle Console, the simulated deployment.
4. Done on 2026-12-25: the **contract deployment**, sent by the owner.
5. Approve **each transaction** of the first run, in an isolated setup: app and database on the owner's computer, contract and Circle on Arc Testnet. Then `pnpm proof <vault>` writes the evidence.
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
