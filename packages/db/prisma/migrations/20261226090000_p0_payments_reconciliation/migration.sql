-- P0 completion: payments recorded by hand (spec 6.2, 7) and the scheduled stock check (spec 3.1.5).
-- Additive only: two new tables. No existing row is read, changed or marked as paid.
-- Rollback: packages/db/prisma/rollback/20261226090000_p0_payments_reconciliation.down.sql

-- 1. Everything a person records about paying one purchase order, in order. StockAI moves no money and asks no bank:
--    a row is what a person says happened. Append-only: a wrong payment is answered by a VOID row that names it.
CREATE TABLE "order_payment_entries" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  -- position in the order's payment history: two writers can never both add the next entry
  "seq" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  -- the order's own currency (ADR-005); amounts are its minor units
  "currency" TEXT NOT NULL,
  -- PAYMENT, VOID: the amount. RECONCILED: the total recorded as paid at that moment
  "amount_minor" BIGINT,
  -- RECONCILED: what the order came to at that moment. A later change of that figure reopens the question
  "payable_minor" BIGINT,
  "paid_on" DATE,
  -- CREDIT_TERMS: the day the supplier agreed to be paid by
  "due_on" DATE,
  "method" TEXT,
  "reference" TEXT,
  "note" TEXT,
  "document_id" UUID,
  "voids_id" UUID,
  "actor_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_payment_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_payment_entries_seq_positive" CHECK ("seq" >= 1),
  CONSTRAINT "order_payment_entries_currency_format" CHECK ("currency" ~ '^[A-Z]{3,5}$'),
  CONSTRAINT "order_payment_entries_kind_check" CHECK ("kind" IN ('PAYMENT', 'VOID', 'CREDIT_TERMS', 'RECONCILED')),
  CONSTRAINT "order_payment_entries_method_check" CHECK ("method" IS NULL OR "method" IN ('CASH', 'BANK_TRANSFER', 'E_WALLET', 'CARD', 'OTHER')),
  CONSTRAINT "order_payment_entries_payment" CHECK (("kind" = 'PAYMENT') = ("paid_on" IS NOT NULL) AND ("kind" = 'PAYMENT') = ("method" IS NOT NULL)
    AND ("kind" = 'PAYMENT' OR ("reference" IS NULL AND "document_id" IS NULL))),
  CONSTRAINT "order_payment_entries_amount" CHECK (CASE WHEN "kind" IN ('PAYMENT', 'VOID') THEN "amount_minor" IS NOT NULL AND "amount_minor" > 0
    WHEN "kind" = 'RECONCILED' THEN "amount_minor" IS NOT NULL AND "amount_minor" >= 0 ELSE "amount_minor" IS NULL END),
  CONSTRAINT "order_payment_entries_payable" CHECK (("kind" = 'RECONCILED') = ("payable_minor" IS NOT NULL) AND ("payable_minor" IS NULL OR "payable_minor" >= 0)),
  CONSTRAINT "order_payment_entries_due" CHECK (("kind" = 'CREDIT_TERMS') = ("due_on" IS NOT NULL)),
  CONSTRAINT "order_payment_entries_void" CHECK (("kind" = 'VOID') = ("voids_id" IS NOT NULL)),
  -- taking a payment back, agreeing to pay later and accepting a difference always need a reason
  CONSTRAINT "order_payment_entries_reason" CHECK (length(btrim(COALESCE("note", ''))) >= 3
    OR "kind" = 'PAYMENT' OR ("kind" = 'RECONCILED' AND "amount_minor" = "payable_minor"))
);
CREATE UNIQUE INDEX "order_payment_entries_order_id_seq_key" ON "order_payment_entries"("order_id", "seq");
CREATE UNIQUE INDEX "order_payment_entries_voids_id_key" ON "order_payment_entries"("voids_id");
CREATE UNIQUE INDEX "order_payment_entries_id_order_id_key" ON "order_payment_entries"("id", "order_id");
CREATE INDEX "order_payment_entries_store_id_idx" ON "order_payment_entries"("store_id");
ALTER TABLE "order_payment_entries"
  ADD CONSTRAINT "order_payment_entries_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "order_payment_entries_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "order_payment_entries_document_id_store_id_fkey" FOREIGN KEY ("document_id", "store_id") REFERENCES "documents"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- a VOID can only name an entry of the same order
  ADD CONSTRAINT "order_payment_entries_voids_id_order_id_fkey" FOREIGN KEY ("voids_id", "order_id") REFERENCES "order_payment_entries"("id", "order_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "order_payment_entries_append_only" BEFORE UPDATE OR DELETE ON "order_payment_entries"
  FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();
CREATE TRIGGER "order_payment_entries_no_truncate" BEFORE TRUNCATE ON "order_payment_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();

-- 2. Products whose stock figure differed from the sum of their ledger lines when the worker compared them.
--    A finding only: nothing here changes stock. It is closed when a later check finds both figures equal.
CREATE TABLE "stock_mismatches" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "on_hand" BIGINT NOT NULL,
  "ledger_sum" BIGINT NOT NULL,
  "detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" TIMESTAMPTZ(6),
  CONSTRAINT "stock_mismatches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_mismatches_differ" CHECK ("on_hand" <> "ledger_sum")
);
-- one open finding per product, however many workers look at the same time
CREATE UNIQUE INDEX "stock_mismatches_one_open" ON "stock_mismatches"("store_id", "product_id") WHERE "resolved_at" IS NULL;
CREATE INDEX "stock_mismatches_store_id_detected_at_idx" ON "stock_mismatches"("store_id", "detected_at" DESC);
ALTER TABLE "stock_mismatches"
  ADD CONSTRAINT "stock_mismatches_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "stock_mismatches_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
