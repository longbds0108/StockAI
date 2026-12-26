# ADR-004: Cloud infrastructure (Vercel, Neon, Cloudflare R2, Railway)

- Status: accepted for M3.1 (2026-12-25, owner request). The code is complete; what has run in the cloud so far is listed in the evidence (see `docs/evidence/M3.1.md`).
- Keeps: ADR-002 (PostgreSQL outbox queue). No Redis, BullMQ or MinIO in the cloud.
- Corrects: ADR-003 §6 (link token in the URL path, in-memory rate limit).
- Scope: hosting, storage, delivery of jobs. No change to business rules, UI, or the Arc Testnet restriction (chain 5042002, hard-coded).

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| V[Vercel, sin1<br/>Next.js pages + API]
  B -->|files over 4 MB<br/>signed PUT, 5 min| R[(Cloudflare R2<br/>private bucket)]
  V -->|pooled, role stockai_web| N[(Neon PostgreSQL<br/>data + outbox_jobs)]
  V -->|read, write, delete| R
  W[Railway, Singapore<br/>worker: OCR + forecast] -->|role stockai_worker| N
  W -->|read, delete orphans| R
  O[Owner's machine] -->|DIRECT_URL<br/>migrations, backup| N
```

The web app and the worker never call each other. The web app writes a job row in the same transaction as the business change; the worker claims it with `FOR UPDATE SKIP LOCKED`.

## Decisions

### 1. Neon: two connection strings
- `DATABASE_URL` (pooled host) for the web app, `DIRECT_URL` (host without `-pooler`) for migrations and backups. Neon's pooler is PgBouncer in transaction mode: no session advisory locks, no `SET`, no `LISTEN` ([Neon: connection pooling](https://neon.com/docs/connect/connection-pooling)).
- The app only uses transaction-scoped locks (`pg_try_advisory_xact_lock`, `pg_advisory_xact_lock`), so it works through the pooler. Prisma Migrate takes a session lock, so a pooled URL is refused for migrations.
- If `DATABASE_URL` and `DIRECT_URL` name different databases, migration stops. Without this, a test run that overrides only one of them could migrate the database in the other.
- The session is pinned to UTC with the `TimeZone` startup parameter, one of the few the pooler accepts.
- **Lock order** (new rule): store lock, then store row, then forecast-queue lock, always last. M3 used one lock for both jobs, and a product edit during a receipt could deadlock (PostgreSQL 40P01). Reproduced and fixed in `test/lock-order.test.ts`. M3.2 extends it: every write to stock, sales or products locks the store row before its first write (`lockStoreRow`), because a day's sales and a movement of the same product took the store row and the stock row in opposite order.

### 2. R2 behind `StorageProvider`
- `LocalStorageProvider` for development, `R2StorageProvider` for staging and production, chosen by `STORAGE_DRIVER`. A hosted deployment refuses to start with local storage.
- The bucket is private. People read files only through the app: session, store membership, permission, then a SHA-256 check, then a stream. No signed download URL exists, so none can leak.
- Objects are written once (`If-None-Match: *`) and never overwritten.
- **Large files.** Vercel limits a request body to 4.5 MB ([limits](https://vercel.com/docs/functions/limitations)) and StockAI accepts 10 MB. Files above 4 MB go to a staging key with a signed PUT (one key, exact size, 5 minutes). The server reads them back, runs the same checks as for any upload, and writes its own copy under a new key. The browser's URL can therefore never change an accepted file.
- **File stored, database failed.** Every object has a `storage_uploads` row written first. The document row and `COMMITTED` are one transaction. Anything left is deleted at once, or by the worker's sweep after 30 minutes. `COMMITTED` and `DELETING` are conditional updates from `PENDING`, so a file in use cannot be deleted.

### 3. One worker service on Railway
- A Docker image with one bundled file and four runtime packages. Tesseract is WebAssembly and its Vietnamese model is an npm package: no system package and no download at run time.
- OCR and forecasts run in separate lanes, so a queue of photos does not delay forecasts.
- SIGTERM: stop claiming, give running jobs 20 s, then hand the rest back without using an attempt. After a hard kill, the stale window (10 minutes) recovers the job.
- A storage outage defers a job without using an attempt (for up to 24 hours). A file that kills the process every time ends as "failed" with manual entry offered.
- `/health` stays 200 during a database or storage outage, because a restart would not help.
- `railway.json` is deprecated for new services, so the service is described in `.railway/railway.ts` ([Railway IaC](https://docs.railway.com/infrastructure-as-code)).

### 4. Security
- **Supplier link: `/supplier#<token>`.** Vercel logs request paths ([runtime logs](https://vercel.com/docs/logs/runtime)), so a token in the path is a credential in a log. Browsers never send the part after `#`. The page sends it in an `Authorization` header. Links created before M3.1 stop working and must be created again.
- **M3 stored raw link tokens** in `idempotency_records` (the saved response held the URL). The route no longer saves its response, and the migration deletes the old rows.
- **Rate limits in PostgreSQL**, one atomic upsert per check, shared by all instances. Supplier links: 60 per hour per token and 300 per hour per address. Sign-in emails: 5 per 10 minutes per mailbox and 20 per address. The address is trusted only on Vercel, which overwrites `X-Forwarded-For` ([headers](https://vercel.com/docs/headers/request-headers)). It is stored as a keyed hash.
- **Least privilege** (`packages/db/prisma/roles.sql`): `stockai_web` cannot change the schema or edit the ledger or audit log. `stockai_worker` cannot read users, sessions or suppliers, and cannot write stock. Each service has its own R2 token.
- **A hosted worker refuses to start** if it holds a Circle, Auth.js, Google, email, LLM or migration credential.
- Logs go through one redaction function (connection strings, signed URLs, link tokens, bearer tokens).

### 5. Sign-in
- `AUTH_URL` is always `APP_URL`, so callbacks and links never depend on the request's host.
- Email sign-in works through Resend's HTTP API when `EMAIL_PROVIDER=resend`. Without a provider the form is disabled and says so. Since 2026-12-26 a Gmail account works too ([ADR-009](ADR-009-email-code-sign-in-and-wallet.md)).
- `APP_ENV=production` means the VND store app. It does not enable a mainnet; there is no such setting.

## Alternatives not chosen
- **Vercel Cron or functions for OCR:** a page needs seconds of CPU and hundreds of MB; a function would be cut off, and the queue would need polling anyway.
- **Signed download URLs:** they work for anyone who has the link, for as long as it lives, without a permission check.
- **A bucket lifecycle rule instead of the sweep:** it cannot know which objects a document uses. A rule on the `uploads/` prefix is still a useful second net.
- **Redis for rate limits:** another service and credential for one counter.

## Consequences
- A worker that polls keeps Neon awake all month: about 180 compute-hours at 0.25 CU, above the 100 free hours. An always-on pilot needs Neon's paid Launch plan, or the worker must be stopped outside opening hours. See the cost section in `docs/deployment.md`.
- Each rate-limit check is one more database round trip.
- Text-layer PDFs and photos are read. Scanned PDFs still need manual entry (unchanged from M1).
