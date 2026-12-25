-- Reverts 20261225180000_revenue_and_cost. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy the previous application code first; it does not use these tables. Products, sales, stock and orders are not
-- touched. Selling prices and costs that people typed exist only here, so the script refuses while there are any.
-- To roll back anyway, back them up first, then run it with:  -v ON_ERROR_STOP=1 -c "SET stockai.discard_amounts = 'yes'"
DO $$
BEGIN
  IF COALESCE(current_setting('stockai.discard_amounts', true), '') <> 'yes'
     AND (EXISTS (SELECT 1 FROM "sale_amounts") OR EXISTS (SELECT 1 FROM "inventory_cost_entries" WHERE "basis" = 'ENTERED'))
  THEN RAISE EXCEPTION 'selling prices or costs entered by people would be lost: back up sale_amounts and inventory_cost_entries first'; END IF;
END $$;
DROP INDEX "inventory_movements_store_id_type_happened_at_idx";
DROP TABLE "inventory_costs";
DROP TABLE "inventory_cost_entries";
DROP TABLE "sale_amounts";
DROP TRIGGER "products_price_since" ON "products";
DROP FUNCTION "product_price_since"();
ALTER TABLE "products" DROP COLUMN "price_since";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261225180000_revenue_and_cost';
