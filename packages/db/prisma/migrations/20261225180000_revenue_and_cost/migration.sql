-- Revenue, inventory value and gross profit (M3.2 hardening). Additive only: no existing row is read, changed or priced.
-- Rollback: packages/db/prisma/rollback/20261225180000_revenue_and_cost.down.sql
--
-- Sales and stock history recorded before this migration has no selling price and mostly no cost. It stays that way
-- until a person enters them: the reports say "incomplete" instead of showing an invented number.

-- 1. Since when a shelf price has been in force. NULL = set before this migration; then products.updated_at is the
--    latest moment the price can have changed. A trigger keeps it, so the previous release cannot get it wrong.
ALTER TABLE "products" ADD COLUMN "price_since" TIMESTAMPTZ(6);
CREATE FUNCTION "product_price_since"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."price_vnd" IS DISTINCT FROM OLD."price_vnd" OR NEW."price_currency" IS DISTINCT FROM OLD."price_currency" THEN
    NEW."price_since" := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "products_price_since" BEFORE INSERT OR UPDATE ON "products"
  FOR EACH ROW EXECUTE FUNCTION "product_price_since"();

-- 2. What a day's sale of one product was worth when it was recorded, or what was refunded for a customer return.
--    Append-only: a correction is a new revision with a reason; the highest revision counts.
CREATE TABLE "sale_amounts" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "sale_id" UUID,
  "movement_id" UUID,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "qty" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  -- all amounts: minor units of currency (ADR-005)
  "unit_price_minor" BIGINT,
  "gross_minor" BIGINT NOT NULL,
  "discount_minor" BIGINT NOT NULL DEFAULT 0,
  "net_minor" BIGINT NOT NULL,
  "source" TEXT NOT NULL,
  "reason" TEXT,
  "actor_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sale_amounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sale_amounts_one_subject" CHECK (("sale_id" IS NULL) <> ("movement_id" IS NULL)),
  CONSTRAINT "sale_amounts_revision_positive" CHECK ("revision" >= 1),
  CONSTRAINT "sale_amounts_later_revision_has_reason" CHECK ("revision" = 1 OR length(btrim("reason")) >= 3),
  CONSTRAINT "sale_amounts_currency_format" CHECK ("currency" ~ '^[A-Z]{3,5}$'),
  CONSTRAINT "sale_amounts_source_check" CHECK ("source" IN ('ENTERED', 'SHELF_PRICE', 'CSV', 'COMPLETED')),
  CONSTRAINT "sale_amounts_arithmetic" CHECK ("qty" >= 0 AND "gross_minor" >= 0 AND "discount_minor" >= 0 AND "net_minor" >= 0
    AND "net_minor" = "gross_minor" - "discount_minor"),
  -- a sale has a unit price; a refund is one amount
  CONSTRAINT "sale_amounts_unit_price" CHECK (("sale_id" IS NOT NULL) = ("unit_price_minor" IS NOT NULL)
    AND ("unit_price_minor" IS NULL OR ("unit_price_minor" >= 0 AND "gross_minor" = "unit_price_minor" * "qty")))
);
CREATE UNIQUE INDEX "sale_amounts_sale_id_revision_key" ON "sale_amounts"("sale_id", "revision");
CREATE UNIQUE INDEX "sale_amounts_movement_id_revision_key" ON "sale_amounts"("movement_id", "revision");
CREATE INDEX "sale_amounts_store_id_idx" ON "sale_amounts"("store_id");
ALTER TABLE "sale_amounts"
  ADD CONSTRAINT "sale_amounts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sale_amounts_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sale_amounts_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "daily_sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sale_amounts_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "sale_amounts_append_only" BEFORE UPDATE OR DELETE ON "sale_amounts"
  FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();
CREATE TRIGGER "sale_amounts_no_truncate" BEFORE TRUNCATE ON "sale_amounts"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();

-- 3. The cost side of the stock ledger: one entry per movement, in order, plus the costs a person sets. Append-only.
CREATE TABLE "inventory_cost_entries" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  -- position in the product's cost history: two writers can never both add the next entry
  "seq" INTEGER NOT NULL,
  -- NULL: a person set the cost of the stock on hand
  "movement_id" UUID,
  "basis" TEXT NOT NULL,
  "qty_delta" INTEGER NOT NULL,
  "currency" TEXT,
  -- NULL = unknown, never "free"
  "value_delta" BIGINT,
  "qty_after" INTEGER NOT NULL,
  "value_after" BIGINT,
  "reason" TEXT,
  "actor_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_cost_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inventory_cost_entries_basis_check" CHECK ("basis" IN ('PURCHASE_ORDER', 'INVOICE', 'ENTERED', 'AVERAGE', 'REVERSAL', 'UNKNOWN')),
  CONSTRAINT "inventory_cost_entries_currency_format" CHECK ("currency" IS NULL OR "currency" ~ '^[A-Z]{3,5}$'),
  CONSTRAINT "inventory_cost_entries_after" CHECK ("seq" >= 1 AND "qty_after" >= 0 AND ("value_after" IS NULL OR "value_after" >= 0) AND ("qty_after" > 0 OR "value_after" = 0)),
  CONSTRAINT "inventory_cost_entries_amount_has_currency" CHECK ("value_delta" IS NULL OR "currency" IS NOT NULL),
  CONSTRAINT "inventory_cost_entries_set" CHECK ("movement_id" IS NOT NULL
    OR ("qty_delta" = 0 AND "basis" = 'ENTERED' AND "value_after" IS NOT NULL AND "currency" IS NOT NULL AND length(btrim("reason")) >= 3))
);
CREATE UNIQUE INDEX "inventory_cost_entries_product_id_seq_key" ON "inventory_cost_entries"("product_id", "seq");
CREATE UNIQUE INDEX "inventory_cost_entries_movement_id_key" ON "inventory_cost_entries"("movement_id");
CREATE INDEX "inventory_cost_entries_store_id_idx" ON "inventory_cost_entries"("store_id");
ALTER TABLE "inventory_cost_entries"
  ADD CONSTRAINT "inventory_cost_entries_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "inventory_cost_entries_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "inventory_cost_entries_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "inventory_cost_entries_append_only" BEFORE UPDATE OR DELETE ON "inventory_cost_entries"
  FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();
CREATE TRIGGER "inventory_cost_entries_no_truncate" BEFORE TRUNCATE ON "inventory_cost_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();

-- 4. Current cost per product: a cache of the last entry, like inventory_balances is for the ledger
CREATE TABLE "inventory_costs" (
  "store_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "seq" INTEGER NOT NULL,
  "qty" INTEGER NOT NULL,
  -- total cost of the units on hand, minor units of currency; NULL = unknown
  "value_minor" BIGINT,
  "currency" TEXT,
  "gap" TEXT,
  -- the last known average as a fraction, for goods returned after stock ran out
  "last_value_minor" BIGINT,
  "last_qty" INTEGER,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_costs_pkey" PRIMARY KEY ("product_id", "store_id"),
  CONSTRAINT "inventory_costs_state" CHECK ("qty" >= 0 AND ("value_minor" IS NULL) = ("gap" IS NOT NULL) AND ("value_minor" IS NULL OR "value_minor" >= 0)
    AND ("qty" > 0 OR "value_minor" = 0) AND ("qty" = 0 OR "value_minor" IS NULL OR "currency" IS NOT NULL)),
  CONSTRAINT "inventory_costs_gap_check" CHECK ("gap" IS NULL OR "gap" IN ('COST_MISSING', 'MIXED_CURRENCY')),
  CONSTRAINT "inventory_costs_last" CHECK (("last_value_minor" IS NULL) = ("last_qty" IS NULL) AND ("last_qty" IS NULL OR "last_qty" > 0))
);
CREATE INDEX "inventory_costs_store_id_idx" ON "inventory_costs"("store_id");
ALTER TABLE "inventory_costs"
  ADD CONSTRAINT "inventory_costs_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "inventory_costs_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 5. Purchases and returns of a period
CREATE INDEX "inventory_movements_store_id_type_happened_at_idx" ON "inventory_movements"("store_id", "type", "happened_at");
