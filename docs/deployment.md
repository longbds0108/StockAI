# Deploying StockAI (Vercel + Neon + R2 + Railway)

For the person who owns the cloud accounts. Architecture and reasons: [ADR-004](decisions/ADR-004-cloud-infrastructure.md). What has been tested: [M3.1 evidence](evidence/M3.1.md).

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

If you use Vercel's Neon integration, it adds the **owner's** credentials to the project, for Preview too. Remove that connection (not the database) and set `DATABASE_URL` yourself, for Production only.

By hand instead of the script: `DATABASE_URL="$DIRECT_URL" pnpm db:migrate`, then `packages/db/prisma/roles.sql` as its header describes.

Later migrations: apply them **before** deploying the code that needs them. Every push to `main` deploys, so run this first:
```bash
bash packages/db/scripts/neon-branch-check.sh            # 1. on a Neon branch made for this: the full rehearsal
bash packages/db/scripts/migrate-neon.sh --production    # 2. production, only after step 1 passed for the same migrations
```
Each asks for the owner string (hidden) and works out by itself whether the database is production or a copy: production's worker writes a heartbeat every 30 seconds, a branch's stands still. If it cannot tell, it changes nothing. `migrate-neon.sh` without `--production` accepts only a branch. Both refuse migrations that drop, delete or rewrite data, and compare a checksum of every existing table before and after. The proof is written to `.data/migration-evidence/` (ignored by Git; no data, host name or password in it). No password is changed. `setup-neon.sh` is for a new project only: it sets new passwords. A migration that adds a table must add its grants to both `scripts/neon-guard.sh` and `prisma/roles.sql`.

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
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `RESEND_API_KEY` | optional: `resend`, a sender on a domain verified there, and its key |
| `LLM_API_KEY`, `LLM_MODEL` | optional: a DeepSeek key turns the read-only assistant on; empty model = `deepseek-flash`. Store figures then go to DeepSeek ([what exactly](evidence/assistant.md)). `AI_MODE=off` turns it off. Never on Railway |
| `FX_PROVIDER` | optional. Empty = Frankfurter, then ExchangeRate-API, both without a key. `off` = no converted amounts. `mock` is refused outside local development |
| `ENABLE_ARC_TESTNET`, `CIRCLE_CLIENT_KEY`, `ARC_RPC_URL` | optional, Arc Testnet demo stores only |

Set up Google or email before the first sign-in: a passkey can only be added by someone who is already signed in. Do **not** set `DIRECT_URL`, `CIRCLE_API_KEY` or `CIRCLE_ENTITY_SECRET` here in M3.1. Passkeys belong to the host in `APP_URL`; changing the domain later means adding them again.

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

## 5. Check after every deployment

1. `/api/health/ready` returns 200.
2. Sign in. Upload one small photo and one photo above 5 MB (the second tests CORS and the signed upload).
3. Wait for the draft, confirm it, and check that stock rose once.
4. Create an order and a supplier link; open the link in a private window and answer it.
5. In the Vercel logs, search for the text after `#` in that link. There must be no result.
6. Redeploy the worker while a photo is being read. The draft must still appear, once.

## 6. Moving existing local documents to R2

```bash
export DATABASE_URL=…  STORAGE_ENDPOINT=…  STORAGE_BUCKET=…  STORAGE_ACCESS_KEY=…  STORAGE_SECRET_KEY=…
pnpm --filter @stockai/worker storage:migrate -- --from "$PWD/.data/documents"            # dry run
pnpm --filter @stockai/worker storage:migrate -- --from "$PWD/.data/documents" --apply
```

`DATABASE_URL` is the database that lists these documents. Every file is compared with the SHA-256 in the database, before and after the copy. Switch `STORAGE_DRIVER` only when the command exits with 0 (`problems` is empty). It never deletes the local files; keep them until a backup of the bucket exists.

## 7. Backup and restore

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

**Rolling back a release.** Code: promote the previous Vercel deployment and redeploy the previous Railway one. The ADR-005 migration only adds columns and tables, so M3.1 code runs on it, but that code reads every amount as dong: once a store has saved an amount in another currency, do not go back to M3.1 code. Fix forward instead. The M3.1 migration only adds tables, so M3 code runs on it. Undo the migration itself only if you must: `packages/db/prisma/rollback/20261225090000_cloud_infrastructure.down.sql`.

## 8. Monitoring

| Watch | Where | Act when |
|---|---|---|
| `GET /api/health/ready` | any uptime monitor, every 5 minutes | not 200 twice in a row |
| `"worker"` in that response | same | `stale` or `none`: the Railway service is down |
| Logs with `"level":"error"` | Vercel, Railway | `worker.loop_error` repeats, or `ocr.exhausted_failed` appears |
| Queue age | `SELECT type, status, count(*), min(due_at) FROM outbox_jobs WHERE status IN ('PENDING','RUNNING') GROUP BY 1,2` | oldest `due_at` more than 10 minutes ago |
| Files waiting for deletion | `SELECT status, count(*) FROM storage_uploads GROUP BY 1` | `DELETING` keeps growing |

## 9. Cost control

Prices from the providers' pages in December 2026; check them before you decide.

| Service | Free allowance | What uses it up |
|---|---|---|
| Neon | 100 compute-hours and 1 GB per project per month | The worker polls all day, so the database never sleeps: about 180 hours at 0.25 CU. Launch is $0.106 per compute-hour, about $19 a month, plus $0.35 per GB |
| R2 | 10 GB, 1 million writes, 10 million reads, no egress fee | 10 GB is thousands of invoice photos |
| Railway | a small trial credit only | Charged for the memory and CPU used, all day. One replica, `WORKER_CONCURRENCY=1`. Set a usage limit in the workspace |
| DeepSeek | none; prepaid balance | About 1,650 tokens in and 130 out per question: under $0.001 at the December 2026 peak price of `deepseek-flash`. Limits in code: 30 questions per person per hour, 100 per store and 500 in total per day |
| Vercel | Hobby is for non-commercial use | A shop with paying customers needs Pro. Set a spend limit |

Stopping the worker outside opening hours lets Neon sleep. Uploads made meanwhile wait and are read when it starts again.
