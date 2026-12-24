-- M2.1 (A1): per-store data revision.
--
-- Every write that changes a forecast input increments stores.data_revision IN THE SAME TRANSACTION, through a
-- statement-level trigger. A forecast run records the revision of the snapshot it read; it may publish only while
-- the store is still at that revision. Timestamps are not used to decide what a run saw.

ALTER TABLE "stores" ADD COLUMN "data_revision" INTEGER NOT NULL DEFAULT 0;

-- a run whose inputs changed while it was computing ends here; no result rows are written for it
ALTER TYPE "ForecastRunStatus" ADD VALUE 'SUPERSEDED';

-- the store revision the run's inputs were read at (same snapshot as the reads)
ALTER TABLE "forecast_runs" ADD COLUMN "input_revision" INTEGER;

CREATE OR REPLACE FUNCTION bump_store_revision_from_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE stores s SET data_revision = s.data_revision + 1
    FROM (SELECT DISTINCT store_id FROM changed_rows) c
   WHERE s.id = c.store_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION bump_store_revision_from_settings() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE stores s SET data_revision = s.data_revision + 1
    FROM (
      SELECT DISTINCT n.store_id
        FROM new_rows n
        JOIN old_rows o ON o.id = n.id
       WHERE (o.estimated_daily_sales, o.safety_stock, o.lead_days, o.moq, o.review_days, o.pack_size, o.active)
             IS DISTINCT FROM
             (n.estimated_daily_sales, n.safety_stock, n.lead_days, n.moq, n.review_days, n.pack_size, n.active)
    ) c
   WHERE s.id = c.store_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION bump_store_revision_from_confirmed_drafts() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE stores s SET data_revision = s.data_revision + 1
    FROM (SELECT DISTINCT store_id FROM changed_rows WHERE status = 'CONFIRMED') c
   WHERE s.id = c.store_id;
  RETURN NULL;
END;
$$;

-- sales: inserts and deletes (corrections are new rows)
CREATE TRIGGER daily_sales_revision_insert AFTER INSERT ON "daily_sales"
  REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_changes();
CREATE TRIGGER daily_sales_revision_delete AFTER DELETE ON "daily_sales"
  REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_changes();

-- stock: movements (append-only) and counts
CREATE TRIGGER inventory_movements_revision_insert AFTER INSERT ON "inventory_movements"
  REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_changes();
CREATE TRIGGER inventory_counts_revision_insert AFTER INSERT ON "inventory_counts"
  REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_changes();

-- products: new products, and changes to the settings the forecast reads (renames do not count)
CREATE TRIGGER products_revision_insert AFTER INSERT ON "products"
  REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_changes();
CREATE TRIGGER products_revision_update AFTER UPDATE ON "products"
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_settings();

-- invoices: a confirmed draft sets the unit cost used for expected cost
CREATE TRIGGER extraction_drafts_revision_insert AFTER INSERT ON "extraction_drafts"
  REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_confirmed_drafts();
CREATE TRIGGER extraction_drafts_revision_update AFTER UPDATE ON "extraction_drafts"
  REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION bump_store_revision_from_confirmed_drafts();
