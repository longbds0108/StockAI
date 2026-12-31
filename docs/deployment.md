# Deploying StockAI (Vercel + Neon + R2 + Railway + Arc Testnet)

For the person who owns the cloud accounts. Architecture and reasons: [ADR-004](decisions/ADR-004-cloud-infrastructure.md) and, for payments, [ADR-006](decisions/ADR-006-m4-escrow-vault.md). What has been tested: [M3.1 evidence](evidence/M3.1.md).

Do the whole guide for **staging** first. Repeat it for production with new resources and new passwords. Secrets are typed into the provider dashboards or your own shell only: never into Git, chat or a ticket.

| Environment | Database | Bucket | `APP_ENV` |
|---|---|---|---|
| Local | `stockai_dev` on your machine | `.data/documents` | `local` |
| Tests, CI | `stockai_test`, `stockai_e2e`, `*_test` | temporary folders | `local` |
| Staging | own Neon project | `stockai-staging` | `staging` |
| Production | own Neon project | `stockai-production` | `production` |

Tests refuse any database whose name does not contain `test` or `e2e`. Do not point `TEST_DATABASE_URL` or `E2E_DATABASE_URL` at Neon production.

## 1. Neon

1. Create a project in **Singapore** (`aws-ap-southeast-1`), PostgreSQL 16, database `stockai`.
2. Copy both connection strings of the owner role: the direct one (no `-pooler`) and the pooled one.
3. Apply the migrations and create the two limited roles, at the commit you will deploy. The script asks for the owner string (hidden), checks the result, and puts the two strings below on the clipboard, one after the other:
   ```bash
   bash packages/db/scripts/setup-neon.sh
   ```
4. The services use these roles, never the owner:
   - web (Vercel): `stockai_web`, pooled host
   - worker (Railway): `stockai_worker`, host without `-pooler`
   - payment worker (Railway): `stockai_payments`, host without `-pooler`; created in section 5

If you use Vercel's Neon integration, it adds the **owner's** credentials to the project, for Preview too. Remove that connection (not the database) and set `DATABASE_URL` yourself, for Production only.

By hand instead of the script: `DATABASE_URL="$DIRECT_URL" pnpm db:migrate`, then `packages/db/prisma/roles.sql` as its header describes.

Later migrations: apply them **before** deploying the code that needs them. Every push to `main` deploys, so run this first:
```bash
bash packages/db/scripts/neon-branch-check.sh            # 1. on a Neon branch made for this: the full rehearsal
bash packages/db/scripts/migrate-neon.sh --production    # 2. production, only after step 1 passed for the same migrations
```
Each asks for the owner string (hidden) and works out by itself whether the database is production or a copy: production's worker writes a heartbeat every 30 seconds, a branch's stands still. If it cannot tell, it changes nothing. `migrate-neon.sh` without `--production` accepts only a branch. Both refuse migrations that drop, delete or rewrite data, and compare a checksum of every existing table before and after. On production the payment worker keeps reading the chain meanwhile, so there `migrate-neon.sh` leaves out the five columns in which it notes how far it has read (`sync_columns` in the script); amounts, states, limits and addresses of the same rows are compared. The rehearsal on a branch compares every column. The proof is written to `.data/migration-evidence/` (ignored by Git; no data, host name or password in it). No password is changed. `setup-neon.sh` is for a new project only: it sets new passwords. A migration that adds a table must add its grants to both `scripts/neon-guard.sh` and `prisma/roles.sql`.

After a release, check production without changing it: `bash packages/db/scripts/check-production.sh`. It needs the server address but not the owner's password: it puts a short text on the clipboard that creates a temporary read-only role in Neon's SQL Editor, and a second one that removes it ([details](evidence/M3.2-hardening.md#12-read-only-check-of-production)).

## 2. Cloudflare R2

1. Create the bucket (location hint: Asia-Pacific). Leave public access and the `r2.dev` address **off**.
2. Create two API tokens, each limited to this bucket, with **Object Read & Write**: one for the web app, one for the worker (it deletes orphaned files).
3. CORS, so browsers can send large files. Replace the origin with the exact `APP_URL`:
   ```json
   [{ "AllowedOrigins": ["https://staging.example.com"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type", "if-none-match"], "MaxAgeSeconds": 3600 }]
   ```
4. Optional second net: a lifecycle rule that deletes objects under `uploads/` after 1 day.

## 3. Vercel (web app and API)

1. Import the GitHub repository. Root directory `apps/web`; keep "Include files outside the root directory" on. Framework, region (`sin1`) and install command are detected.
2. Set the variables below for the right environment (Preview deployments must not use production values).
3. Deploy, then open `/api/health/ready`. Every check must be `ok`. `worker` stays `none` until step 4.

| Variable | Value |
|---|---|
| `APP_ENV` | `staging` or `production` |
| `NEXT_PUBLIC_APP_MODE` | same as `APP_ENV` |
| `APP_URL` | `https://<your domain>`, no path |
| `DATABASE_URL` | role `stockai_web`, **pooled** host |
| `DATABASE_POOL_MAX` | `5` |
| `AUTH_SECRET` | `openssl rand -base64 32`, one per environment |
| `STORAGE_DRIVER` | `r2` |
| `STORAGE_ENDPOINT` | `https://<account id>.r2.cloudflarestorage.com` |
| `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | bucket and the **web** token |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional. Redirect URI: `<APP_URL>/api/auth/callback/google` |
| `EMAIL_PROVIDER`, `GMAIL_USER`, `GMAIL_APP_PASSWORD` | sign-in codes through Gmail: `gmail`, the address, and an app password of that account. **Secret.** Google limits how many messages an account may send a day: enough for a demo, not for many stores |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `RESEND_API_KEY` | or through Resend: `resend`, a sender on a domain verified there, and its key |
| `LLM_API_KEY`, `LLM_MODEL` | optional: a DeepSeek key turns the assistant on; empty model = `deepseek-flash`. It explains, and shows draft orders that the app calculated; it cannot order, sign or pay. Store figures then go to DeepSeek ([what exactly](evidence/assistant.md)). `AI_MODE=off` turns it off. Never on Railway |
| `ENABLE_ARC_TESTNET` | `true` only after section 5 is done. New stores are then Arc Testnet stores with a vault |
| `CIRCLE_APP_ID` | Circle Console, Wallets, User Controlled, Configurator: the App ID. Public |
| `CIRCLE_API_KEY` | the testnet key (`TEST_API_KEY:…`). **Secret.** The web app uses it for the owner's email wallet only |
| `ARC_RPC_URL` | optional, default `https://rpc.testnet.arc.io` |
| `ARC_FACTORY_ADDRESS`, `ARC_EXECUTOR_ADDRESS`, `ARC_RESOLVER_ADDRESS` | three different public addresses, section 5 |

Set up Google or email, or nobody can sign in: they are the only two ways. Do **not** set `DIRECT_URL` or `CIRCLE_ENTITY_SECRET` here: the web app must not be able to use the executor, and it refuses to start with that secret. The owner's wallet belongs to the email of the account, not to a domain ([ADR-009](decisions/ADR-009-email-code-sign-in-and-wallet.md)).

## 4. Railway (worker)

The Free plan allows one project, 0.5 GB of memory and puts idle services to sleep; the worker needs the Hobby plan.

1. Create an empty project `stockai` with an empty service `worker`, so no deployment starts without its settings:
   ```bash
   npm install --global @railway/cli && railway login
   railway init --name stockai && railway add --service worker
   ```
2. Store the secrets. The script asks for the Neon owner string and the **worker** R2 token (hidden), tests both, sets a new password for `stockai_worker` only, and fills the Railway variables:
   ```bash
   bash apps/worker/scripts/setup-railway.sh
   ```
   By hand instead, in the dashboard: `DATABASE_URL` (role `stockai_worker`, **direct** host), `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` (same bucket, the worker token).
3. Set `APP_ENV` in `.railway/railway.ts` to the environment, then preview and apply. This connects the repository and starts the first deployment:
   ```bash
   npm install --no-save railway@3.26.0        # the module .railway/railway.ts imports
   railway config plan
   railway config apply
   ```
4. The log must show `worker.start` with `"storage":"r2"`. `/api/health/ready` on the web app then reports `"worker":"ok"`.

If the log shows `worker.config`, the message names the setting that is missing or must be removed.

## 5. Arc Testnet payments

Test USDC only. There is no setting for another network. Nothing here runs by itself: each step is one command or one page, and steps 3 and 7 send real testnet transactions. The owner's checklist in Vietnamese, with the order of work and the demo script: [go-live-arc-testnet.md](go-live-arc-testnet.md).

| # | Who | Step |
|---|---|---|
| 1 | Owner | **Database.** Apply the migration (section 1), then `bash packages/db/scripts/setup-payments.sh`. It creates the role `stockai_payments`, which can read and write payments only, and puts its connection string on the clipboard |
| 2 | Anyone | **Check before deploying.** `cd contracts && forge build simulation && node scripts/simulate-arc.mjs`. Runs a whole vault with Arc's own USDC in a read-only call. No key, no transaction. It must end with `"ok": true` |
| 3 | Owner | **Contract.** The code in `contracts/src` must be committed. Make a key once: `~/.foundry/bin/cast wallet new ~/.foundry/keystores stockai-deployer`, and send it at least 1.1 test USDC (the script limits the fee to 1.02) from https://faucet.circle.com (Arc Testnet). Then `bash contracts/scripts/deploy-testnet.sh` (simulation), and the same with `--broadcast` (asks for the word `deploy`). The address is checked against the build and recorded in `contracts/deployments/arc-testnet.json`. The factory has no owner and holds no money: the deployer key has no power afterwards |
| 4 | Owner | **Executor.** `CIRCLE_API_KEY` (a `TEST_API_KEY:…`) in `.env`, then `pnpm --filter @stockai/payment-worker setup:executor`. It makes the entity secret, registers it once and creates the wallet. Copy the recovery file from `.data/circle` to a safe place outside the computer. Send the executor address 1 test USDC for network fees |
| 5 | Owner | **Resolver.** The address of a wallet that belongs to somebody other than the store owner and other than the executor |
| 6 | Owner | **Settings.** Vercel: `ENABLE_ARC_TESTNET`, `CIRCLE_APP_ID`, `CIRCLE_API_KEY` and the three `ARC_*_ADDRESS`. Railway service `payment-worker`: `DATABASE_URL` (step 1), `ARC_FACTORY_ADDRESS`, `ARC_EXECUTOR_ADDRESS`, `CIRCLE_API_KEY`, `CIRCLE_ENTITY_SECRET`, `CIRCLE_EXECUTOR_WALLET_ID`. Create that service empty first (`railway add --service payment-worker`), so that it does not start without its settings; then `railway config plan` and `railway config apply`. Circle Console, User Controlled, Configurator, Email: the mail server (SMTP) that sends the wallet codes |
| 7 | Owner | **First use**, in the app: open the wallet with the code from the email, send it test USDC (it pays its own fees), create the vault, deposit a small amount, set the limits, allow a supplier. Each is confirmed in Circle's window after a review; a deposit asks twice. A new vault has limits of 0 and pays nothing |

`ENABLE_ARC_TESTNET=true` decides what kind of store is **new**. Existing stores keep working without a vault.

**Payment worker.** Its log must show `payments.start` and `/health` must answer. It refuses to start with a sign-in secret, a storage key, a language model key or a Circle key that is not a testnet key. Without the three Circle values it still reads the chain, and funds nothing. On Railway it is a service of its own; the OCR and forecast worker refuses to start if it is given a Circle credential.

**Record what happened.** After the first order is paid: `pnpm proof <vault address>` reads every event of the vault from the network and writes `docs/evidence/arc-proof.json`.

**When something is wrong**

| What you see | Do |
|---|---|
| Treasury page: the payment worker was not seen for some time | Look at the Railway service. Nothing is lost: an authorized order waits, and expires by itself |
| "Needs review" on an operation | Open the order and press "Read from the chain now". Never sign the same thing again before it says failed or canceled |
| A difference between the app and the chain | The chain is right. The app shows the difference and repairs nothing by itself. Do not approve new orders for that vault until it is explained |
| The executor has no test USDC left | Send some from the faucet. Payments continue at the next round |
| A key of the executor may be known to somebody | Freeze the vault, or choose another executor on the Treasury page. The executor can only fund orders the owner has already authorized: it cannot send money anywhere else |

**Going back.** Set `ENABLE_ARC_TESTNET=false` and stop the payment worker. Vaults stay on the chain and belong to their owners. Money in them can be taken out only while the app is on: withdraw first.

## 6. Check after every deployment

1. `/api/health/ready` returns 200.
2. Sign in. Upload one small photo and one photo above 5 MB (the second tests CORS and the signed upload).
3. Wait for the draft, confirm it, and check that stock rose once.
4. Create an order and a supplier link; open the link in a private window and answer it.
5. In the Vercel logs, search for the text after `#` in that link. There must be no result.
6. Redeploy the worker while a photo is being read. The draft must still appear, once.

## 7. Moving existing local documents to R2

```bash
export DATABASE_URL=…  STORAGE_ENDPOINT=…  STORAGE_BUCKET=…  STORAGE_ACCESS_KEY=…  STORAGE_SECRET_KEY=…
pnpm --filter @stockai/worker storage:migrate -- --from "$PWD/.data/documents"            # dry run
pnpm --filter @stockai/worker storage:migrate -- --from "$PWD/.data/documents" --apply
```

`DATABASE_URL` is the database that lists these documents. Every file is compared with the SHA-256 in the database, before and after the copy. Switch `STORAGE_DRIVER` only when the command exits with 0 (`problems` is empty). It never deletes the local files; keep them until a backup of the bucket exists.

## 8. Backup and restore

| What | How | Limit |
|---|---|---|
| Recent mistake in the database | Neon: restore the branch to a time before it | Free plan: last 6 hours. Launch: 7 days |
| Older, or the Neon account is lost | `DIRECT_URL=… packages/db/scripts/backup.sh <encrypted folder>` daily | Only as recent as the last run |
| Documents | R2 has no version history. Copy the bucket to a second one (for example `rclone sync`) weekly | Not automated in M3.1 |

`pg_dump` on your machine must not be older than the server. The staging database is PostgreSQL 18, so version 18 of the client tools is needed (`brew install postgresql@18`, then put its `bin` folder first in `PATH`).

Restore, always into a new, empty database:
```bash
RESTORE_URL=… packages/db/scripts/restore.sh <file.dump>
psql "$RESTORE_URL" -v ON_ERROR_STOP=1 -v web_password=… -v worker_password=… -f packages/db/prisma/roles.sql
```
Then point both services at it, worker first stopped, web app second. Practise with `packages/db/scripts/drill.sh` (test databases only).

**Worker settings for the stock check.** `WORKER_JOBS` (default `ocr,forecast,reconcile`) chooses what one worker does. `.railway/railway.ts` sets all three.

**Rolling back a release.** The migration of the payments (`20261226120000_usdc_budget_chain`) only adds tables and columns, so the previous code runs on it. Undo it only if you must, and never when a vault exists: `packages/db/prisma/rollback/20261226150000_email_wallet.down.sql` first (it refuses while a store has an owner wallet), then `20261226120000_usdc_budget_chain.down.sql`. Code: promote the previous Vercel deployment and redeploy the previous Railway one. The ADR-005 migration only adds columns and tables, so M3.1 code runs on it, but that code reads every amount as dong: once a store has saved an amount in another currency, do not go back to M3.1 code. Fix forward instead. The M3.1 migration only adds tables, so M3 code runs on it. Undo the migration itself only if you must: `packages/db/prisma/rollback/20261225090000_cloud_infrastructure.down.sql`.

## 9. Monitoring

| Watch | Where | Act when |
|---|---|---|
| `GET /api/health/ready` | any uptime monitor, every 5 minutes | not 200 twice in a row |
| `"worker"` in that response | same | `stale` or `none`: the Railway service is down |
| Logs with `"level":"error"` | Vercel, Railway | `worker.loop_error` repeats, or `ocr.exhausted_failed` appears |
| Queue age | `SELECT type, status, count(*), min(due_at) FROM outbox_jobs WHERE status IN ('PENDING','RUNNING') GROUP BY 1,2` | oldest `due_at` more than 10 minutes ago |
| Daily stock check | Dashboard and inventory page of the store; log `reconcile.mismatch` | A product is listed. Stock was changed outside the app, or there is a bug. Do not count the product again to hide it: compare its ledger lines first |
| Payment worker | Treasury page; Railway log `chain.one_failed`, `chain.reconcile_failed` | The same vault or operation is named for more than an hour |
| Files waiting for deletion | `SELECT status, count(*) FROM storage_uploads GROUP BY 1` | `DELETING` keeps growing |

## 10. Cost control

Prices from the providers' pages in December 2026; check them before you decide.

| Service | Free allowance | What uses it up |
|---|---|---|
| Neon | 100 compute-hours and 1 GB per project per month | The worker polls all day, so the database never sleeps: about 180 hours at 0.25 CU. Launch is $0.106 per compute-hour, about $19 a month, plus $0.35 per GB |
| R2 | 10 GB, 1 million writes, 10 million reads, no egress fee | 10 GB is thousands of invoice photos |
| Railway | a small trial credit only | Charged for the memory and CPU used, all day. One replica, `WORKER_CONCURRENCY=1`. Set a usage limit in the workspace |
| DeepSeek | none; prepaid balance | About 1,650 tokens in and 130 out per question: under $0.001 at the December 2026 peak price of `deepseek-flash`. Limits in code: 30 questions per person per hour, 100 per store and 500 in total per day |
| Vercel | Hobby is for non-commercial use | A shop with paying customers needs Pro. Set a spend limit |

Stopping the worker outside opening hours lets Neon sleep. Uploads made meanwhile wait and are read when it starts again.
