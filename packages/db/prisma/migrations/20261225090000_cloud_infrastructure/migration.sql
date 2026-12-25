-- M3.1 cloud infrastructure (ADR-004). Additive only: no business table changes.
-- Rollback: packages/db/prisma/rollback/20261225090000_cloud_infrastructure.down.sql

-- Fixed-window rate limits shared by every web instance. Keys are SHA-256 digests: no email, IP or token is stored.
CREATE TABLE "rate_limits" (
    "key_hash" CHAR(64) NOT NULL,
    "count" INTEGER NOT NULL,
    "reset_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("key_hash")
);
CREATE INDEX "rate_limits_reset_at_idx" ON "rate_limits"("reset_at");

-- One row per object written to storage, created BEFORE the object. The document row and COMMITTED are written in the
-- same transaction; a row left PENDING after expires_at is an orphan and its object is deleted by the worker.
CREATE TABLE "storage_uploads" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "object_key" TEXT NOT NULL,
    "staging_key" TEXT,
    "file_name" TEXT,
    "declared_size" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),
    CONSTRAINT "storage_uploads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "storage_uploads_purpose_check" CHECK ("purpose" IN ('INVOICE', 'EVIDENCE')),
    CONSTRAINT "storage_uploads_status_check" CHECK ("status" IN ('PENDING', 'COMMITTED', 'DELETING', 'DELETED')),
    CONSTRAINT "storage_uploads_size_check" CHECK ("declared_size" IS NULL OR "declared_size" > 0)
);
CREATE UNIQUE INDEX "storage_uploads_object_key_key" ON "storage_uploads"("object_key");
CREATE UNIQUE INDEX "storage_uploads_staging_key_key" ON "storage_uploads"("staging_key");
CREATE INDEX "storage_uploads_status_expires_at_idx" ON "storage_uploads"("status", "expires_at");
ALTER TABLE "storage_uploads" ADD CONSTRAINT "storage_uploads_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Liveness of background workers, for monitoring. No business meaning.
CREATE TABLE "worker_heartbeats" (
    "worker_id" TEXT NOT NULL,
    "jobs" TEXT NOT NULL,
    "version" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "jobs_done" INTEGER NOT NULL DEFAULT 0,
    "jobs_failed" INTEGER NOT NULL DEFAULT 0,
    "stopped_at" TIMESTAMPTZ(6),
    CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("worker_id")
);
CREATE INDEX "worker_heartbeats_last_seen_at_idx" ON "worker_heartbeats"("last_seen_at");

-- Security fix: the response of "create supplier link" (it holds the raw link token) was stored for idempotent replay.
-- The route no longer stores it; remove the copies already saved. The links themselves (hash only) are untouched.
DELETE FROM "idempotency_records" WHERE "scope" LIKE 'POST %/supplier-link';
