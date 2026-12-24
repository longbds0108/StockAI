-- CreateEnum
CREATE TYPE "MovementType" AS ENUM ('OPENING', 'RECEIPT', 'SALE', 'SHRINKAGE', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'COUNT_ADJUSTMENT', 'CORRECTION');

-- CreateEnum
CREATE TYPE "MovementSource" AS ENUM ('MANUAL', 'COUNT', 'IMPORT', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "CountStatus" AS ENUM ('APPLIED', 'NO_CHANGE');

-- CreateTable
CREATE TABLE "inventory_balances" (
    "store_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "on_hand" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "last_counted_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_balances_pkey" PRIMARY KEY ("product_id","store_id")
);

-- CreateTable
CREATE TABLE "inventory_movements" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "type" "MovementType" NOT NULL,
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "happened_at" TIMESTAMPTZ(6) NOT NULL,
    "source_type" "MovementSource" NOT NULL,
    "source_id" TEXT NOT NULL,
    "source_line" INTEGER NOT NULL DEFAULT 0,
    "actor_id" UUID,
    "reason" TEXT,
    "corrects_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_counts" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "counted_qty" INTEGER NOT NULL,
    "expected_qty" INTEGER NOT NULL,
    "expected_version" INTEGER NOT NULL,
    "status" "CountStatus" NOT NULL,
    "counted_at" TIMESTAMPTZ(6) NOT NULL,
    "actor_id" UUID NOT NULL,
    "movement_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_counts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_balances_store_id_idx" ON "inventory_balances"("store_id");

-- CreateIndex
CREATE INDEX "inventory_movements_store_id_product_id_happened_at_idx" ON "inventory_movements"("store_id", "product_id", "happened_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_movements_store_id_source_type_source_id_source_l_key" ON "inventory_movements"("store_id", "source_type", "source_id", "source_line");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_movement_id_key" ON "inventory_counts"("movement_id");

-- CreateIndex
CREATE INDEX "inventory_counts_store_id_product_id_counted_at_idx" ON "inventory_counts"("store_id", "product_id", "counted_at" DESC);

-- AddForeignKey
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Hand-written guards (spec §3.1) ----------

-- Stock can never go negative; versions start at 1.
ALTER TABLE "inventory_balances"
  ADD CONSTRAINT "inventory_balances_on_hand_nonnegative" CHECK ("on_hand" >= 0),
  ADD CONSTRAINT "inventory_balances_version_positive" CHECK ("version" >= 1);

-- Each movement changes stock, keeps it non-negative, and has the sign its type implies.
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_delta_nonzero" CHECK ("delta" <> 0),
  ADD CONSTRAINT "inventory_movements_balance_after_nonnegative" CHECK ("balance_after" >= 0),
  ADD CONSTRAINT "inventory_movements_source_line_nonnegative" CHECK ("source_line" >= 0),
  ADD CONSTRAINT "inventory_movements_source_id_not_blank" CHECK (length(trim("source_id")) > 0),
  ADD CONSTRAINT "inventory_movements_sign_by_type" CHECK (
    ("type" IN ('OPENING', 'RECEIPT', 'CUSTOMER_RETURN') AND "delta" > 0)
    OR ("type" IN ('SALE', 'SHRINKAGE', 'SUPPLIER_RETURN') AND "delta" < 0)
    OR ("type" IN ('COUNT_ADJUSTMENT', 'CORRECTION'))
  ),
  ADD CONSTRAINT "inventory_movements_correction_has_target" CHECK (
    ("type" = 'CORRECTION') = ("corrects_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "inventory_movements_correction_has_reason" CHECK (
    "type" <> 'CORRECTION' OR length(trim(coalesce("reason", ''))) > 0
  ),
  ADD CONSTRAINT "inventory_movements_corrects_id_fkey"
    FOREIGN KEY ("corrects_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT;

-- Opening stock is recorded once per product.
CREATE UNIQUE INDEX "inventory_movements_one_opening_per_product"
  ON "inventory_movements" ("store_id", "product_id") WHERE "type" = 'OPENING';

-- A movement can be corrected at most once.
CREATE UNIQUE INDEX "inventory_movements_one_correction_per_target"
  ON "inventory_movements" ("corrects_id") WHERE "corrects_id" IS NOT NULL;

ALTER TABLE "inventory_counts"
  ADD CONSTRAINT "inventory_counts_quantities_nonnegative" CHECK ("counted_qty" >= 0 AND "expected_qty" >= 0),
  ADD CONSTRAINT "inventory_counts_version_positive" CHECK ("expected_version" >= 0),
  ADD CONSTRAINT "inventory_counts_status_matches_movement" CHECK (
    ("status" = 'APPLIED' AND "movement_id" IS NOT NULL AND "counted_qty" <> "expected_qty")
    OR ("status" = 'NO_CHANGE' AND "movement_id" IS NULL AND "counted_qty" = "expected_qty")
  ),
  ADD CONSTRAINT "inventory_counts_movement_id_fkey"
    FOREIGN KEY ("movement_id") REFERENCES "inventory_movements"("id") ON DELETE RESTRICT;

-- Ledger and counts are append-only: corrections are new rows, never edits.
CREATE FUNCTION "inventory_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% rejected)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "inventory_movements_no_update_delete"
  BEFORE UPDATE OR DELETE ON "inventory_movements"
  FOR EACH ROW EXECUTE FUNCTION "inventory_append_only"();
CREATE TRIGGER "inventory_movements_no_truncate"
  BEFORE TRUNCATE ON "inventory_movements"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();
CREATE TRIGGER "inventory_counts_no_update_delete"
  BEFORE UPDATE OR DELETE ON "inventory_counts"
  FOR EACH ROW EXECUTE FUNCTION "inventory_append_only"();
CREATE TRIGGER "inventory_counts_no_truncate"
  BEFORE TRUNCATE ON "inventory_counts"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();
