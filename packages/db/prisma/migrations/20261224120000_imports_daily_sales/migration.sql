-- CreateEnum
CREATE TYPE "ImportKind" AS ENUM ('PRODUCTS', 'SALES');

-- CreateEnum
CREATE TYPE "SalesSource" AS ENUM ('POS', 'CSV', 'MANUAL', 'INFERRED');

-- CreateTable
CREATE TABLE "import_batches" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "kind" "ImportKind" NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "row_count" INTEGER NOT NULL,
    "created_count" INTEGER NOT NULL,
    "skipped_count" INTEGER NOT NULL,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_sales" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "qty" INTEGER NOT NULL,
    "source" "SalesSource" NOT NULL,
    "stockout_flag" BOOLEAN NOT NULL DEFAULT false,
    "missing_flag" BOOLEAN NOT NULL DEFAULT false,
    "provenance" TEXT NOT NULL,
    "snapshot_version" INTEGER NOT NULL DEFAULT 1,
    "batch_id" UUID,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_sales_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_batches_store_id_created_at_idx" ON "import_batches"("store_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "import_batches_store_id_kind_file_sha256_key" ON "import_batches"("store_id", "kind", "file_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "import_batches_id_store_id_key" ON "import_batches"("id", "store_id");

-- CreateIndex
CREATE INDEX "daily_sales_store_id_date_idx" ON "daily_sales"("store_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "daily_sales_store_id_product_id_date_source_snapshot_versio_key" ON "daily_sales"("store_id", "product_id", "date", "source", "snapshot_version");

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sales" ADD CONSTRAINT "daily_sales_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sales" ADD CONSTRAINT "daily_sales_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sales" ADD CONSTRAINT "daily_sales_batch_id_store_id_fkey" FOREIGN KEY ("batch_id", "store_id") REFERENCES "import_batches"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written (not expressible in Prisma schema) ------------------------------------------

ALTER TABLE "import_batches"
  ADD CONSTRAINT "import_batches_sha256_format" CHECK ("file_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "import_batches_file_name_len" CHECK (length("file_name") BETWEEN 1 AND 200),
  ADD CONSTRAINT "import_batches_counts" CHECK ("row_count" >= 0 AND "created_count" >= 0 AND "skipped_count" >= 0
    AND "created_count" + "skipped_count" <= "row_count");

ALTER TABLE "daily_sales"
  ADD CONSTRAINT "daily_sales_qty_nonnegative" CHECK ("qty" >= 0),
  ADD CONSTRAINT "daily_sales_snapshot_positive" CHECK ("snapshot_version" >= 1),
  ADD CONSTRAINT "daily_sales_provenance_present" CHECK (length(btrim("provenance")) > 0),
  -- a CSV row always points at its batch
  ADD CONSTRAINT "daily_sales_csv_has_batch" CHECK ("source" <> 'CSV' OR "batch_id" IS NOT NULL);

-- never silently overwrite sales history or an import record
CREATE TRIGGER "daily_sales_no_update_delete"
  BEFORE UPDATE OR DELETE ON "daily_sales"
  FOR EACH ROW EXECUTE FUNCTION "inventory_append_only"();
CREATE TRIGGER "daily_sales_no_truncate"
  BEFORE TRUNCATE ON "daily_sales"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();
CREATE TRIGGER "import_batches_no_update_delete"
  BEFORE UPDATE OR DELETE ON "import_batches"
  FOR EACH ROW EXECUTE FUNCTION "inventory_append_only"();
CREATE TRIGGER "import_batches_no_truncate"
  BEFORE TRUNCATE ON "import_batches"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();
