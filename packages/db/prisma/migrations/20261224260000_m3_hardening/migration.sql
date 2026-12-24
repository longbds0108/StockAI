-- M3 hardening (2026-12-24). Builds on 20261224250000_m3_procurement; no existing row is rewritten.

-- 1. State machine: NEEDS_REVIEW (spec 6.2: PARTIALLY_RECEIVED -> NEEDS_REVIEW, manual resolution or return)
ALTER TYPE "OrderStatus" ADD VALUE 'NEEDS_REVIEW' BEFORE 'RECEIVED';

-- 2. Goods receipt: units delivered beyond the order are recorded, never stocked (qty_excess)
ALTER TABLE "receipt_lines" ADD COLUMN "qty_excess" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "receipt_lines" DROP CONSTRAINT "receipt_lines_quantities_nonnegative";
ALTER TABLE "receipt_lines" DROP CONSTRAINT "receipt_lines_nonempty";
ALTER TABLE "receipt_lines"
  ADD CONSTRAINT "receipt_lines_quantities_nonnegative" CHECK ("qty_good" >= 0 AND "qty_damaged" >= 0 AND "qty_wrong" >= 0 AND "qty_excess" >= 0),
  ADD CONSTRAINT "receipt_lines_nonempty" CHECK ("qty_good" + "qty_damaged" + "qty_wrong" + "qty_excess" > 0);

-- 3. Invoice (OCR draft) linked to the purchase order it documents. A linked invoice never writes stock.
ALTER TABLE "extraction_drafts" ADD COLUMN "purchase_order_id" UUID;
ALTER TABLE "extraction_drafts"
  ADD CONSTRAINT "extraction_drafts_purchase_order_id_store_id_fkey"
  FOREIGN KEY ("purchase_order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "extraction_drafts_store_id_purchase_order_id_idx" ON "extraction_drafts"("store_id", "purchase_order_id");

-- 4. Delivery evidence: content hash, manifest version, and the proof hash (append-only rows)
ALTER TABLE "delivery_proofs"
  ADD COLUMN "document_sha256" CHAR(64),
  ADD COLUMN "manifest_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "proof_hash" CHAR(64) NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000';
ALTER TABLE "delivery_proofs" ALTER COLUMN "proof_hash" DROP DEFAULT;
ALTER TABLE "delivery_proofs" DROP CONSTRAINT "delivery_proofs_kind_check";
ALTER TABLE "delivery_proofs"
  ADD CONSTRAINT "delivery_proofs_kind_check" CHECK ("kind" IN ('PHOTO', 'TRACKING', 'DELIVERY_NOTE', 'INVOICE', 'NOTE')),
  ADD CONSTRAINT "delivery_proofs_hashes_hex" CHECK ("proof_hash" ~ '^[0-9a-f]{64}$' AND ("document_sha256" IS NULL OR "document_sha256" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "delivery_proofs_manifest_version_positive" CHECK ("manifest_version" >= 1);

CREATE OR REPLACE FUNCTION "append_only_rows"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
CREATE TRIGGER "delivery_proofs_append_only" BEFORE UPDATE OR DELETE ON "delivery_proofs"
  FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();

-- 5. Evidence documents are immutable: content can never be swapped and the file cannot be deleted
CREATE OR REPLACE FUNCTION "evidence_document_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."source" = 'EVIDENCE' THEN RAISE EXCEPTION 'evidence documents cannot be deleted' USING ERRCODE = '42501'; END IF;
    RETURN OLD;
  END IF;
  IF OLD."source" = 'EVIDENCE' AND (
       NEW."object_key" IS DISTINCT FROM OLD."object_key"
    OR NEW."sha256" IS DISTINCT FROM OLD."sha256"
    OR NEW."size_bytes" IS DISTINCT FROM OLD."size_bytes"
    OR NEW."content_type" IS DISTINCT FROM OLD."content_type"
    OR NEW."file_name" IS DISTINCT FROM OLD."file_name"
    OR NEW."source" IS DISTINCT FROM OLD."source"
    OR NEW."store_id" IS DISTINCT FROM OLD."store_id"
    OR NEW."uploaded_by" IS DISTINCT FROM OLD."uploaded_by"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at") THEN
    RAISE EXCEPTION 'evidence file content is immutable; upload a new file instead' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "documents_evidence_immutable" BEFORE UPDATE OR DELETE ON "documents"
  FOR EACH ROW EXECUTE FUNCTION "evidence_document_immutable"();

-- 6. Dispute evidence snapshot: taken when the case is opened, frozen afterwards
ALTER TABLE "disputes"
  ADD COLUMN "evidence_hash" CHAR(64),
  ADD COLUMN "evidence_count" INTEGER,
  ADD COLUMN "evidence_snapshot_at" TIMESTAMPTZ(6);
ALTER TABLE "disputes"
  ADD CONSTRAINT "disputes_evidence_hash_hex" CHECK ("evidence_hash" IS NULL OR "evidence_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "disputes_snapshot_complete" CHECK (("evidence_hash" IS NULL) = ("evidence_snapshot_at" IS NULL) AND ("evidence_hash" IS NULL) = ("evidence_count" IS NULL));
CREATE OR REPLACE FUNCTION "dispute_snapshot_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."evidence_hash" IS NOT NULL AND (
       NEW."evidence_hash" IS DISTINCT FROM OLD."evidence_hash"
    OR NEW."evidence_count" IS DISTINCT FROM OLD."evidence_count"
    OR NEW."evidence_snapshot_at" IS DISTINCT FROM OLD."evidence_snapshot_at") THEN
    RAISE EXCEPTION 'dispute evidence snapshot is frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "disputes_snapshot_frozen" BEFORE UPDATE ON "disputes"
  FOR EACH ROW EXECUTE FUNCTION "dispute_snapshot_frozen"();

-- 7. Interface for M4 (escrow). Data model only: no application code writes these rows in M3.
-- 7a. Supplier wallets must be verified before any escrow term may name them
CREATE TABLE "supplier_wallets" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "address" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
  "verification_method" TEXT,
  "verified_at" TIMESTAMPTZ(6),
  "verified_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "supplier_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_wallets_address_format" CHECK ("address" ~ '^0x[0-9a-fA-F]{40}$'),
  CONSTRAINT "supplier_wallets_status_check" CHECK ("status" IN ('UNVERIFIED', 'VERIFIED')),
  CONSTRAINT "supplier_wallets_method_check" CHECK ("verification_method" IS NULL OR "verification_method" IN ('SIGNED_CHALLENGE')),
  CONSTRAINT "supplier_wallets_verified_complete" CHECK (("status" = 'VERIFIED') = ("verified_at" IS NOT NULL AND "verification_method" IS NOT NULL))
);
ALTER TABLE "supplier_wallets"
  ADD CONSTRAINT "supplier_wallets_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "supplier_wallets_supplier_id_store_id_fkey" FOREIGN KEY ("supplier_id", "store_id") REFERENCES "suppliers"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "supplier_wallets_store_id_supplier_id_address_key" ON "supplier_wallets"("store_id", "supplier_id", "address");
CREATE UNIQUE INDEX "supplier_wallets_id_store_id_key" ON "supplier_wallets"("id", "store_id");

-- 7b. Escrow terms frozen per order revision. Append-only: a change means a new row, never an update.
CREATE TABLE "order_escrow_terms" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "order_number" TEXT NOT NULL,
  "order_revision" INTEGER NOT NULL,
  "content_hash" CHAR(64) NOT NULL,
  "buyer_wallet" TEXT NOT NULL,
  "supplier_wallet_id" UUID NOT NULL,
  "payment_asset" TEXT NOT NULL,
  "payment_decimals" INTEGER NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "payment_amount_units" BIGINT NOT NULL,
  "confirmation_deadline" TIMESTAMPTZ(6) NOT NULL,
  "shipping_deadline" TIMESTAMPTZ(6) NOT NULL,
  "inspection_deadline" TIMESTAMPTZ(6) NOT NULL,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "order_escrow_terms_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_escrow_terms_revision_positive" CHECK ("order_revision" >= 1),
  CONSTRAINT "order_escrow_terms_content_hash_hex" CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "order_escrow_terms_buyer_wallet_format" CHECK ("buyer_wallet" ~ '^0x[0-9a-fA-F]{40}$'),
  CONSTRAINT "order_escrow_terms_asset_usdc" CHECK ("payment_asset" = 'USDC' AND "payment_decimals" = 6),
  CONSTRAINT "order_escrow_terms_chain_arc_testnet" CHECK ("chain_id" = 5042002),
  CONSTRAINT "order_escrow_terms_amount_positive" CHECK ("payment_amount_units" > 0),
  CONSTRAINT "order_escrow_terms_deadlines_ordered" CHECK ("confirmation_deadline" <= "shipping_deadline" AND "shipping_deadline" <= "inspection_deadline")
);
ALTER TABLE "order_escrow_terms"
  ADD CONSTRAINT "order_escrow_terms_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "order_escrow_terms_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "order_escrow_terms_supplier_wallet_fkey" FOREIGN KEY ("supplier_wallet_id", "store_id") REFERENCES "supplier_wallets"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "order_escrow_terms_order_id_order_revision_key" ON "order_escrow_terms"("order_id", "order_revision");
CREATE TRIGGER "order_escrow_terms_append_only" BEFORE UPDATE OR DELETE ON "order_escrow_terms"
  FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();

-- 7c. Once escrow terms exist for an order, its money, parties and lines cannot change
CREATE OR REPLACE FUNCTION "order_escrow_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "order_escrow_terms" t WHERE t."order_id" = OLD."id") AND (
       NEW."supplier_id" IS DISTINCT FROM OLD."supplier_id"
    OR NEW."quote_id" IS DISTINCT FROM OLD."quote_id"
    OR NEW."subtotal_vnd" IS DISTINCT FROM OLD."subtotal_vnd"
    OR NEW."shipping_fee_vnd" IS DISTINCT FROM OLD."shipping_fee_vnd"
    OR NEW."total_vnd" IS DISTINCT FROM OLD."total_vnd") THEN
    RAISE EXCEPTION 'order % is locked by escrow terms; its parties and amounts cannot change', OLD."number" USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "purchase_orders_escrow_locked" BEFORE UPDATE ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION "order_escrow_locked"();

CREATE OR REPLACE FUNCTION "order_line_escrow_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_uuid UUID := COALESCE(NEW."order_id", OLD."order_id");
BEGIN
  IF TG_OP = 'DELETE' OR (
       NEW."product_id" IS DISTINCT FROM OLD."product_id"
    OR NEW."qty_ordered" IS DISTINCT FROM OLD."qty_ordered"
    OR NEW."unit_price_vnd" IS DISTINCT FROM OLD."unit_price_vnd"
    OR NEW."line_total_vnd" IS DISTINCT FROM OLD."line_total_vnd") THEN
    IF EXISTS (SELECT 1 FROM "order_escrow_terms" t WHERE t."order_id" = order_uuid) THEN
      RAISE EXCEPTION 'order lines are locked by escrow terms' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "purchase_order_lines_escrow_locked" BEFORE UPDATE OR DELETE ON "purchase_order_lines"
  FOR EACH ROW EXECUTE FUNCTION "order_line_escrow_locked"();

-- 8. A confirmed invoice that adds stock on its own (M1 path) can back at most one receipt. NULLs are distinct
-- in a unique index, so ordinary receipts (no invoice) are unaffected.
ALTER TABLE "receipts" ADD COLUMN "invoice_document_id" UUID;
ALTER TABLE "receipts"
  ADD CONSTRAINT "receipts_invoice_document_id_store_id_fkey"
  FOREIGN KEY ("invoice_document_id", "store_id") REFERENCES "documents"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "receipts_store_id_invoice_document_id_key" ON "receipts"("store_id", "invoice_document_id");

-- 9. Supplier link GET is read-only: the view counter is removed (nothing writes it any more)
ALTER TABLE "supplier_links" DROP CONSTRAINT "supplier_links_view_count_nonnegative";
ALTER TABLE "supplier_links" DROP COLUMN "view_count";

-- 10. Escrow terms may name only a VERIFIED supplier wallet (spec: supplier wallet verified before use)
CREATE OR REPLACE FUNCTION "escrow_requires_verified_wallet"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "supplier_wallets" w WHERE w."id" = NEW."supplier_wallet_id" AND w."status" = 'VERIFIED') THEN
    RAISE EXCEPTION 'supplier wallet is not verified' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "order_escrow_terms_wallet_verified" BEFORE INSERT ON "order_escrow_terms"
  FOR EACH ROW EXECUTE FUNCTION "escrow_requires_verified_wallet"();
