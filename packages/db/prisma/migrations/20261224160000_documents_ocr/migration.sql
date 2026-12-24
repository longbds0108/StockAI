-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('QUEUED', 'PROCESSING', 'NEEDS_REVIEW', 'FAILED', 'CONFIRMED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "DocumentSource" AS ENUM ('UPLOAD', 'CAMERA');

-- CreateEnum
CREATE TYPE "DraftStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "page_count" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "file_name" TEXT NOT NULL,
    "source" "DocumentSource" NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'QUEUED',
    "last_error" TEXT,
    "uploaded_by" UUID NOT NULL,
    "retention_until" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extraction_drafts" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "provider" TEXT NOT NULL,
    "raw_json" JSONB NOT NULL,
    "validated_json" JSONB NOT NULL,
    "status" "DraftStatus" NOT NULL DEFAULT 'DRAFT',
    "confidence" DECIMAL(4,3) NOT NULL,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "invoice_key" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "extraction_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_jobs" (
    "id" UUID NOT NULL,
    "store_id" UUID,
    "type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "dedupe_key" TEXT NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "locked_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "outbox_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_object_key_key" ON "documents"("object_key");

-- CreateIndex
CREATE INDEX "documents_store_id_created_at_idx" ON "documents"("store_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "documents_store_id_sha256_key" ON "documents"("store_id", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "documents_id_store_id_key" ON "documents"("id", "store_id");

-- CreateIndex
CREATE UNIQUE INDEX "extraction_drafts_document_id_key" ON "extraction_drafts"("document_id");

-- CreateIndex
CREATE INDEX "extraction_drafts_store_id_status_idx" ON "extraction_drafts"("store_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "extraction_drafts_document_id_store_id_key" ON "extraction_drafts"("document_id", "store_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_jobs_dedupe_key_key" ON "outbox_jobs"("dedupe_key");

-- CreateIndex
CREATE INDEX "outbox_jobs_status_due_at_idx" ON "outbox_jobs"("status", "due_at");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_drafts" ADD CONSTRAINT "extraction_drafts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_drafts" ADD CONSTRAINT "extraction_drafts_document_id_store_id_fkey" FOREIGN KEY ("document_id", "store_id") REFERENCES "documents"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written (not expressible in Prisma schema) ------------------------------------------

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_sha256_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "documents_content_type" CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  ADD CONSTRAINT "documents_size" CHECK ("size_bytes" > 0 AND "size_bytes" <= 10485760),
  ADD CONSTRAINT "documents_pages" CHECK ("page_count" IS NULL OR "page_count" BETWEEN 1 AND 10),
  ADD CONSTRAINT "documents_object_key_format" CHECK ("object_key" ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  ADD CONSTRAINT "documents_object_key_in_store" CHECK (split_part("object_key", '/', 1) = "store_id"::text),
  ADD CONSTRAINT "documents_version" CHECK ("version" >= 1);

ALTER TABLE "extraction_drafts"
  ADD CONSTRAINT "extraction_drafts_confidence" CHECK ("confidence" >= 0 AND "confidence" <= 1),
  ADD CONSTRAINT "extraction_drafts_version" CHECK ("version" >= 1),
  ADD CONSTRAINT "extraction_drafts_review" CHECK ("status" = 'DRAFT' OR ("reviewed_by" IS NOT NULL AND "reviewed_at" IS NOT NULL));

-- one confirmed draft per invoice identity per store (duplicate invoice detection)
CREATE UNIQUE INDEX "extraction_drafts_confirmed_invoice_key"
  ON "extraction_drafts" ("store_id", "invoice_key") WHERE "status" = 'CONFIRMED' AND "invoice_key" IS NOT NULL;

ALTER TABLE "outbox_jobs"
  ADD CONSTRAINT "outbox_jobs_attempts" CHECK ("attempts" >= 0 AND "max_attempts" >= 1 AND "attempts" <= "max_attempts");

-- a confirmed draft is evidence for ledger rows: freeze it; drafts are never deleted
CREATE FUNCTION "extraction_draft_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'extraction_drafts rows cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'extraction draft % is % and frozen', OLD."id", OLD."status" USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "extraction_drafts_guard"
  BEFORE UPDATE OR DELETE ON "extraction_drafts"
  FOR EACH ROW EXECUTE FUNCTION "extraction_draft_guard"();

CREATE TRIGGER "documents_no_delete"
  BEFORE DELETE ON "documents"
  FOR EACH ROW EXECUTE FUNCTION "inventory_append_only"();
