-- M2 hardening (additive): the staleness check looks for rows created or moved after a run's inputs were read.
-- Without these indexes each check scanned every row of the store (about 70 ms per check at 3.6 million sales rows).
CREATE INDEX "daily_sales_store_id_created_at_idx" ON "daily_sales"("store_id", "created_at");
CREATE INDEX "inventory_counts_store_id_created_at_idx" ON "inventory_counts"("store_id", "created_at");
CREATE INDEX "inventory_movements_store_id_happened_at_idx" ON "inventory_movements"("store_id", "happened_at");
