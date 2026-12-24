-- M3 Supplier & Procurement: suppliers, quotes, purchase orders, supplier links, receipts, disputes.
-- Generated from the Prisma schema (prisma migrate diff), then the invariants below were added by hand.

-- CreateEnum
CREATE TYPE "SupplierStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ContactChannel" AS ENUM ('PHONE', 'ZALO');

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUPPLIER_CONFIRMED', 'AWAITING_DELIVERY', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'REJECTED', 'CANCELED');

-- CreateEnum
CREATE TYPE "SupplierConfirmSource" AS ENUM ('SUPPLIER_LINK', 'OWNER_PHONE');

-- CreateEnum
CREATE TYPE "DisputeReason" AS ENUM ('NOT_DELIVERED', 'SHORT_DELIVERY', 'WRONG_ITEM', 'DAMAGED', 'LATE', 'OTHER');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'RESOLVED');

-- AlterEnum
ALTER TYPE "DocumentSource" ADD VALUE 'EVIDENCE';

-- AlterEnum
ALTER TYPE "MovementSource" ADD VALUE 'PURCHASE';

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "zalo" TEXT,
    "preferred_channel" "ContactChannel" NOT NULL DEFAULT 'PHONE',
    "delivery_terms" TEXT,
    "notes" TEXT,
    "status" "SupplierStatus" NOT NULL DEFAULT 'ACTIVE',
    "trusted" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_products" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_price_vnd" BIGINT NOT NULL,
    "moq_units" INTEGER NOT NULL DEFAULT 1,
    "lead_days" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_price_history" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_price_vnd" BIGINT NOT NULL,
    "moq_units" INTEGER NOT NULL,
    "lead_days" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "quote_id" UUID,
    "actor_id" UUID,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_price_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotes" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "shipping_fee_vnd" BIGINT NOT NULL DEFAULT 0,
    "delivery_terms" TEXT,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "confirmed_by" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_lines" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_price_vnd" BIGINT NOT NULL,
    "moq_units" INTEGER NOT NULL,
    "lead_days" INTEGER NOT NULL,

    CONSTRAINT "quote_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "currency" TEXT NOT NULL DEFAULT 'VND',
    "subtotal_vnd" BIGINT NOT NULL,
    "shipping_fee_vnd" BIGINT NOT NULL DEFAULT 0,
    "total_vnd" BIGINT NOT NULL,
    "expected_delivery_date" DATE NOT NULL,
    "delivery_deadline" TIMESTAMPTZ(6) NOT NULL,
    "source_run_id" UUID,
    "note" TEXT,
    "approved_hash" TEXT,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "supplier_confirmed_at" TIMESTAMPTZ(6),
    "supplier_confirm_source" "SupplierConfirmSource",
    "disputed" BOOLEAN NOT NULL DEFAULT false,
    "canceled_reason" TEXT,
    "closed_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_lines" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quote_line_id" UUID NOT NULL,
    "qty_ordered" INTEGER NOT NULL,
    "qty_received" INTEGER NOT NULL DEFAULT 0,
    "qty_short" INTEGER NOT NULL DEFAULT 0,
    "unit_price_vnd" BIGINT NOT NULL,
    "moq_units" INTEGER NOT NULL,
    "lead_days" INTEGER NOT NULL,
    "line_total_vnd" BIGINT NOT NULL,

    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "from_status" "OrderStatus",
    "to_status" "OrderStatus" NOT NULL,
    "action" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "actor_id" UUID,
    "note" TEXT,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "approved_hash" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" TEXT,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_links" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_confirmations" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "decision" TEXT NOT NULL,
    "source" "SupplierConfirmSource" NOT NULL,
    "link_id" UUID,
    "actor_id" UUID,
    "note" TEXT,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipts" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "delivery_ref" TEXT NOT NULL,
    "delivered_at" TIMESTAMPTZ(6),
    "received_by" UUID NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_lines" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "qty_good" INTEGER NOT NULL,
    "qty_damaged" INTEGER NOT NULL DEFAULT 0,
    "qty_wrong" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,

    CONSTRAINT "receipt_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "reason" "DisputeReason" NOT NULL,
    "description" TEXT NOT NULL,
    "opened_by" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolution_note" TEXT,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_events" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "note" TEXT,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_proofs" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "document_id" UUID,
    "tracking_number" TEXT,
    "note" TEXT,
    "recorded_by" UUID NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "suppliers_store_id_status_idx" ON "suppliers"("store_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_store_id_name_key" ON "suppliers"("store_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_id_store_id_key" ON "suppliers"("id", "store_id");

-- CreateIndex
CREATE INDEX "supplier_products_store_id_product_id_idx" ON "supplier_products"("store_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_products_supplier_id_product_id_key" ON "supplier_products"("supplier_id", "product_id");

-- CreateIndex
CREATE INDEX "supplier_price_history_store_id_supplier_id_product_id_chan_idx" ON "supplier_price_history"("store_id", "supplier_id", "product_id", "changed_at" DESC);

-- CreateIndex
CREATE INDEX "quotes_store_id_supplier_id_status_idx" ON "quotes"("store_id", "supplier_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_id_store_id_key" ON "quotes"("id", "store_id");

-- CreateIndex
CREATE INDEX "quote_lines_store_id_product_id_idx" ON "quote_lines"("store_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "quote_lines_quote_id_product_id_key" ON "quote_lines"("quote_id", "product_id");

-- CreateIndex
CREATE INDEX "purchase_orders_store_id_status_idx" ON "purchase_orders"("store_id", "status");

-- CreateIndex
CREATE INDEX "purchase_orders_store_id_supplier_id_idx" ON "purchase_orders"("store_id", "supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_id_store_id_key" ON "purchase_orders"("id", "store_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_store_id_number_key" ON "purchase_orders"("store_id", "number");

-- CreateIndex
CREATE INDEX "purchase_order_lines_store_id_product_id_idx" ON "purchase_order_lines"("store_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_order_id_product_id_key" ON "purchase_order_lines"("order_id", "product_id");

-- CreateIndex
CREATE INDEX "order_events_store_id_order_id_at_idx" ON "order_events"("store_id", "order_id", "at");

-- CreateIndex
CREATE INDEX "approvals_store_id_order_id_idx" ON "approvals"("store_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_links_token_hash_key" ON "supplier_links"("token_hash");

-- CreateIndex
CREATE INDEX "supplier_links_store_id_order_id_idx" ON "supplier_links"("store_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_confirmations_order_id_revision_key" ON "supplier_confirmations"("order_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_order_id_delivery_ref_key" ON "receipts"("order_id", "delivery_ref");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_id_store_id_key" ON "receipts"("id", "store_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_lines_receipt_id_order_line_id_key" ON "receipt_lines"("receipt_id", "order_line_id");

-- CreateIndex
CREATE INDEX "disputes_store_id_status_idx" ON "disputes"("store_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "disputes_id_store_id_key" ON "disputes"("id", "store_id");

-- CreateIndex
CREATE INDEX "dispute_events_store_id_dispute_id_at_idx" ON "dispute_events"("store_id", "dispute_id", "at");

-- CreateIndex
CREATE INDEX "delivery_proofs_store_id_order_id_idx" ON "delivery_proofs"("store_id", "order_id");

-- AddForeignKey
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_supplier_id_store_id_fkey" FOREIGN KEY ("supplier_id", "store_id") REFERENCES "suppliers"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_history" ADD CONSTRAINT "supplier_price_history_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_history" ADD CONSTRAINT "supplier_price_history_supplier_id_store_id_fkey" FOREIGN KEY ("supplier_id", "store_id") REFERENCES "suppliers"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_history" ADD CONSTRAINT "supplier_price_history_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_supplier_id_store_id_fkey" FOREIGN KEY ("supplier_id", "store_id") REFERENCES "suppliers"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_quote_id_store_id_fkey" FOREIGN KEY ("quote_id", "store_id") REFERENCES "quotes"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_store_id_fkey" FOREIGN KEY ("supplier_id", "store_id") REFERENCES "suppliers"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_quote_id_store_id_fkey" FOREIGN KEY ("quote_id", "store_id") REFERENCES "quotes"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_links" ADD CONSTRAINT "supplier_links_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_links" ADD CONSTRAINT "supplier_links_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_confirmations" ADD CONSTRAINT "supplier_confirmations_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_confirmations" ADD CONSTRAINT "supplier_confirmations_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_confirmations" ADD CONSTRAINT "supplier_confirmations_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "supplier_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_receipt_id_store_id_fkey" FOREIGN KEY ("receipt_id", "store_id") REFERENCES "receipts"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_order_line_id_fkey" FOREIGN KEY ("order_line_id") REFERENCES "purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_events" ADD CONSTRAINT "dispute_events_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_events" ADD CONSTRAINT "dispute_events_dispute_id_store_id_fkey" FOREIGN KEY ("dispute_id", "store_id") REFERENCES "disputes"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_proofs" ADD CONSTRAINT "delivery_proofs_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_proofs" ADD CONSTRAINT "delivery_proofs_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_proofs" ADD CONSTRAINT "delivery_proofs_document_id_store_id_fkey" FOREIGN KEY ("document_id", "store_id") REFERENCES "documents"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- M3 invariants that Prisma cannot express (hand-written, reviewed)
-- ---------------------------------------------------------------------------

-- money and quantities never negative; a line's total equals unit price x quantity
ALTER TABLE "supplier_products"
  ADD CONSTRAINT "supplier_products_price_nonnegative" CHECK ("unit_price_vnd" >= 0),
  ADD CONSTRAINT "supplier_products_moq_positive" CHECK ("moq_units" >= 1),
  ADD CONSTRAINT "supplier_products_lead_nonnegative" CHECK ("lead_days" >= 0);
ALTER TABLE "supplier_price_history"
  ADD CONSTRAINT "supplier_price_history_price_nonnegative" CHECK ("unit_price_vnd" >= 0),
  ADD CONSTRAINT "supplier_price_history_source_check" CHECK ("source" IN ('CATALOG', 'QUOTE'));
ALTER TABLE "quote_lines"
  ADD CONSTRAINT "quote_lines_price_nonnegative" CHECK ("unit_price_vnd" >= 0),
  ADD CONSTRAINT "quote_lines_moq_positive" CHECK ("moq_units" >= 1),
  ADD CONSTRAINT "quote_lines_lead_nonnegative" CHECK ("lead_days" >= 0);
ALTER TABLE "quotes"
  ADD CONSTRAINT "quotes_shipping_nonnegative" CHECK ("shipping_fee_vnd" >= 0);
ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_amounts_consistent" CHECK (
    "subtotal_vnd" >= 0 AND "shipping_fee_vnd" >= 0 AND "total_vnd" = "subtotal_vnd" + "shipping_fee_vnd"),
  ADD CONSTRAINT "purchase_orders_revision_positive" CHECK ("revision" >= 1),
  ADD CONSTRAINT "purchase_orders_closed_has_time" CHECK (
    ("status" IN ('CLOSED')) = ("closed_at" IS NOT NULL)),
  ADD CONSTRAINT "purchase_orders_approved_has_hash" CHECK (
    ("approved_hash" IS NULL) OR ("approved_at" IS NOT NULL AND "approved_by" IS NOT NULL));
ALTER TABLE "purchase_order_lines"
  ADD CONSTRAINT "purchase_order_lines_qty_positive" CHECK ("qty_ordered" > 0),
  ADD CONSTRAINT "purchase_order_lines_received_nonnegative" CHECK ("qty_received" >= 0 AND "qty_short" >= 0),
  ADD CONSTRAINT "purchase_order_lines_never_over_ordered" CHECK ("qty_received" + "qty_short" <= "qty_ordered"),
  ADD CONSTRAINT "purchase_order_lines_price_nonnegative" CHECK ("unit_price_vnd" >= 0),
  ADD CONSTRAINT "purchase_order_lines_total_consistent" CHECK ("line_total_vnd" = "unit_price_vnd" * "qty_ordered");
ALTER TABLE "order_events"
  ADD CONSTRAINT "order_events_source_check" CHECK ("source" IN ('APP', 'SUPPLIER_LINK', 'OWNER_PHONE', 'SYSTEM'));
ALTER TABLE "approvals"
  ADD CONSTRAINT "approvals_decision_check" CHECK ("decision" IN ('APPROVED', 'REJECTED')),
  ADD CONSTRAINT "approvals_revision_positive" CHECK ("revision" >= 1);
ALTER TABLE "supplier_confirmations"
  ADD CONSTRAINT "supplier_confirmations_decision_check" CHECK ("decision" IN ('CONFIRMED', 'REJECTED')),
  ADD CONSTRAINT "supplier_confirmations_link_for_supplier_only" CHECK (
    ("source" = 'SUPPLIER_LINK') = ("link_id" IS NOT NULL));
ALTER TABLE "supplier_links"
  ADD CONSTRAINT "supplier_links_revision_positive" CHECK ("revision" >= 1),
  ADD CONSTRAINT "supplier_links_view_count_nonnegative" CHECK ("view_count" >= 0);
ALTER TABLE "receipt_lines"
  ADD CONSTRAINT "receipt_lines_quantities_nonnegative" CHECK ("qty_good" >= 0 AND "qty_damaged" >= 0 AND "qty_wrong" >= 0),
  ADD CONSTRAINT "receipt_lines_nonempty" CHECK ("qty_good" + "qty_damaged" + "qty_wrong" > 0);
ALTER TABLE "delivery_proofs"
  ADD CONSTRAINT "delivery_proofs_kind_check" CHECK ("kind" IN ('PHOTO', 'TRACKING', 'DELIVERY_NOTE', 'NOTE'));
ALTER TABLE "dispute_events"
  ADD CONSTRAINT "dispute_events_nonempty" CHECK (length(trim("action")) > 0);

-- append-only history: order timeline, approvals, dispute timeline, price history
CREATE FUNCTION "procurement_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER "order_events_append_only" BEFORE UPDATE OR DELETE ON "order_events"
  FOR EACH ROW EXECUTE FUNCTION "procurement_append_only"();
CREATE TRIGGER "approvals_append_only" BEFORE UPDATE OR DELETE ON "approvals"
  FOR EACH ROW EXECUTE FUNCTION "procurement_append_only"();
CREATE TRIGGER "dispute_events_append_only" BEFORE UPDATE OR DELETE ON "dispute_events"
  FOR EACH ROW EXECUTE FUNCTION "procurement_append_only"();
CREATE TRIGGER "supplier_price_history_append_only" BEFORE UPDATE OR DELETE ON "supplier_price_history"
  FOR EACH ROW EXECUTE FUNCTION "procurement_append_only"();
CREATE TRIGGER "supplier_confirmations_append_only" BEFORE UPDATE OR DELETE ON "supplier_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "procurement_append_only"();
CREATE TRIGGER "receipt_lines_append_only" BEFORE UPDATE OR DELETE ON "receipt_lines"
  FOR EACH ROW EXECUTE FUNCTION "procurement_append_only"();

-- incoming stock changes are forecast inputs: any change to what is on order or received bumps the store revision
CREATE FUNCTION "bump_store_revision_from_orders"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "stores" SET "data_revision" = "data_revision" + 1 WHERE "id" = NEW."store_id";
  RETURN NULL;
END;
$$;
CREATE TRIGGER "purchase_orders_bump_revision" AFTER UPDATE OF "status" ON "purchase_orders"
  FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status")
  EXECUTE FUNCTION "bump_store_revision_from_orders"();
CREATE TRIGGER "purchase_order_lines_bump_revision" AFTER UPDATE OF "qty_ordered", "qty_received", "qty_short" ON "purchase_order_lines"
  FOR EACH ROW WHEN (OLD."qty_ordered" IS DISTINCT FROM NEW."qty_ordered"
    OR OLD."qty_received" IS DISTINCT FROM NEW."qty_received"
    OR OLD."qty_short" IS DISTINCT FROM NEW."qty_short")
  EXECUTE FUNCTION "bump_store_revision_from_orders"();
