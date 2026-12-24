-- M2 forecasting & replenishment. Additive only: two nullable/defaulted product columns and new tables.
-- Does NOT touch the two ledger foreign keys that Prisma does not model (see schema.prisma).

-- CreateEnum
CREATE TYPE "ForecastRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "ForecastTrigger" AS ENUM ('MANUAL', 'SCHEDULED', 'DATA_CHANGE');

-- CreateEnum
CREATE TYPE "ForecastOutcome" AS ENUM ('FORECAST', 'COLD_START', 'NEEDS_INPUT');

-- CreateEnum
CREATE TYPE "ForecastConfidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW', 'NONE');

-- CreateEnum
CREATE TYPE "ReplenishRisk" AS ENUM ('NO_DATA', 'STOCKOUT', 'DEAD_STOCK', 'HIGH', 'MEDIUM', 'OVERSTOCK', 'OK');



-- AlterTable
ALTER TABLE "products" ADD COLUMN     "moq" INTEGER,
ADD COLUMN     "review_days" INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "forecast_runs" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "status" "ForecastRunStatus" NOT NULL DEFAULT 'QUEUED',
    "trigger" "ForecastTrigger" NOT NULL,
    "requested_by" UUID,
    "algorithm_version" TEXT NOT NULL,
    "as_of" DATE NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "data_summary" JSONB,
    "item_count" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "queued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,

    CONSTRAINT "forecast_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forecast_results" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "outcome" "ForecastOutcome" NOT NULL,
    "method" TEXT NOT NULL,
    "confidence" "ForecastConfidence" NOT NULL,
    "daily_mean" DECIMAL(12,3),
    "risk" "ReplenishRisk" NOT NULL,
    "on_hand" INTEGER,
    "days_of_supply" DECIMAL(10,2),
    "stockout_date" DATE,
    "reorder_point" INTEGER,
    "order_up_to" INTEGER,
    "reorder_qty" INTEGER NOT NULL DEFAULT 0,
    "expected_cost_vnd" BIGINT,
    "forecast" JSONB NOT NULL,
    "backtest" JSONB,
    "quality" JSONB NOT NULL,
    "replenishment" JSONB NOT NULL,
    "explanation" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forecast_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "forecast_runs_store_id_status_completed_at_idx" ON "forecast_runs"("store_id", "status", "completed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "forecast_runs_id_store_id_key" ON "forecast_runs"("id", "store_id");

-- CreateIndex
CREATE INDEX "forecast_results_store_id_product_id_created_at_idx" ON "forecast_results"("store_id", "product_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "forecast_results_run_id_product_id_key" ON "forecast_results"("run_id", "product_id");

-- AddForeignKey
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forecast_results" ADD CONSTRAINT "forecast_results_run_id_store_id_fkey" FOREIGN KEY ("run_id", "store_id") REFERENCES "forecast_runs"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forecast_results" ADD CONSTRAINT "forecast_results_product_id_store_id_fkey" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forecast_results" ADD CONSTRAINT "forecast_results_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------- guards (hand-written)

-- Product replenishment inputs: MOQ and review period must make sense.
ALTER TABLE "products" ADD CONSTRAINT "products_moq_check" CHECK ("moq" IS NULL OR "moq" BETWEEN 0 AND 1000000);
ALTER TABLE "products" ADD CONSTRAINT "products_review_days_check" CHECK ("review_days" BETWEEN 1 AND 90);

ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_item_count_check" CHECK ("item_count" >= 0);
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_duration_check" CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0);
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_done_check" CHECK (
  ("status" = 'DONE' AND "completed_at" IS NOT NULL AND "error_code" IS NULL)
  OR ("status" = 'FAILED' AND "completed_at" IS NOT NULL AND "error_code" IS NOT NULL)
  OR ("status" IN ('QUEUED', 'RUNNING') AND "completed_at" IS NULL)
);

ALTER TABLE "forecast_results" ADD CONSTRAINT "forecast_results_qty_check" CHECK (
  ("on_hand" IS NULL OR "on_hand" >= 0) AND "reorder_qty" >= 0
  AND ("daily_mean" IS NULL OR "daily_mean" >= 0)
  AND ("reorder_point" IS NULL OR "reorder_point" >= 0)
  AND ("order_up_to" IS NULL OR "order_up_to" >= 0)
  AND ("expected_cost_vnd" IS NULL OR "expected_cost_vnd" >= 0)
);
-- "no data" is the only case without a confidence, and it never shows a demand number
ALTER TABLE "forecast_results" ADD CONSTRAINT "forecast_results_outcome_check" CHECK (
  ("confidence" = 'NONE') = ("outcome" = 'NEEDS_INPUT')
  AND ("outcome" <> 'NEEDS_INPUT' OR "daily_mean" IS NULL)
);

-- Runs: once DONE or FAILED they are frozen; only status/timing may move before that.
CREATE FUNCTION "forecast_run_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'forecast_runs is append-only (DELETE rejected)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('DONE', 'FAILED') THEN
    RAISE EXCEPTION 'forecast run % is final (%s rejected)', OLD.id, TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.id <> OLD.id OR NEW.store_id <> OLD.store_id OR NEW.trigger <> OLD.trigger
     OR NEW.as_of <> OLD.as_of OR NEW.algorithm_version <> OLD.algorithm_version OR NEW.params <> OLD.params THEN
    RAISE EXCEPTION 'forecast run identity and inputs are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forecast_runs_guard"
  BEFORE UPDATE OR DELETE ON "forecast_runs"
  FOR EACH ROW EXECUTE FUNCTION "forecast_run_guard"();
CREATE TRIGGER "forecast_runs_no_truncate"
  BEFORE TRUNCATE ON "forecast_runs"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();

-- Results are written once, with their run, and never edited.
CREATE TRIGGER "forecast_results_no_update_delete"
  BEFORE UPDATE OR DELETE ON "forecast_results"
  FOR EACH ROW EXECUTE FUNCTION "inventory_append_only"();
CREATE TRIGGER "forecast_results_no_truncate"
  BEFORE TRUNCATE ON "forecast_results"
  FOR EACH STATEMENT EXECUTE FUNCTION "inventory_append_only"();
