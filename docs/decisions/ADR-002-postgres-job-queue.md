# ADR-002: PostgreSQL outbox queue instead of Redis/BullMQ for background jobs

- Status: accepted for M1 and M2 (2026-12-24). Revisit when M5 needs a second queue service.
- Amends: `StockAI_MVP_Technical_Specification.md` §3 (stack: Redis/BullMQ for workers)
- Scope: background OCR (M1) and forecast recalculation (M2). No on-chain work is queued here.

## Context

The spec lists Redis with BullMQ for background work. M1 needs a queue for invoice OCR and
M2 needs one for periodic and manual forecast runs. Both must survive a worker restart and must
not run the same job twice.

The project already has PostgreSQL 16, and every write that matters is already a database transaction
with an audit row. A second service would add a failure mode, a second backup, and a second set of
credentials, with no feature we need yet.

## Decision

Jobs are rows in `outbox_jobs`, written in the same transaction as the business change that
created them (for example, the upload transaction writes the document and its OCR job together).

- A worker claims a job with `SELECT … FOR UPDATE SKIP LOCKED`, so two workers never hold the same job.
- A job that stays `RUNNING` for more than 10 minutes (a crashed worker) is reclaimed.
- Retries use backoff of 15 s, 60 s, then 300 s; `maxAttempts` is 3 for automatic retry.
- A manual retry creates a new job with dedupe key `ocr:<documentId>:<attempt>`, at most 5 in total.
- `dedupeKey` is unique, so enqueueing the same intent twice is a no-op.
- Status changes on the business row are conditional (`UPDATE … WHERE status = …`), so a late
  or duplicate job cannot overwrite a newer result.

The worker is a separate process (`apps/worker`) that polls every `WORKER_POLL_MS`. It does not
accept web requests. Health is exposed only on 127.0.0.1 when `WORKER_HEALTH_PORT` is set.

## Why not Redis now

| Concern | Postgres outbox | Redis/BullMQ |
|---|---|---|
| Enqueue in the same transaction as the business write | yes | no; needs a separate outbox table anyway |
| Survives a crash of Redis | yes (same database as the data) | only with persistence configured |
| Extra service for local dev, CI and the owner | no | yes (Docker or install) |
| Throughput needed in M1–M2 (a few invoices per store per day) | far above need | above need |
| Scheduled and delayed jobs | `dueAt` column | built in |
| Rate limits across processes | not provided; in-memory limits are per process (known limit) | built in |

## Consequences

- Throughput: one poll loop claims a small batch per tick. This is fine for the M1–M2 volume. If it
  becomes a bottleneck, add workers (safe because of `SKIP LOCKED`) before adding a broker.
- Polling adds up to `WORKER_POLL_MS` of latency (default 2 s). The UI refreshes every 2.5 s while a
  document is processing.
- Rate limits are still in memory per web process. They are not a security boundary for M1–M2 and
  must move to the database or Redis before multi-instance deployment.
- Job tables are append-only in spirit: finished rows are kept for audit; a retention job is not built yet.

## Revisit when

- More than one worker host is needed for latency reasons, or
- M5 needs a message queue with fan-out to the Circle executor and indexer, or
- Rate limiting must be shared across several web instances.
