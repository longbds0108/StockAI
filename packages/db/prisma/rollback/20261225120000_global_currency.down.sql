-- Reverts 20261225120000_global_currency. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy application code from before ADR-005 first. That code reads every amount as dong, so this script refuses
-- while any amount is in another currency: rolling back would turn 1.25 USDC into 1,250,000 dong.
-- The ContactChannel value EMAIL stays in the enum (PostgreSQL cannot remove one); older code never writes it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "products" WHERE "price_currency" <> 'VND' AND "price_vnd" IS NOT NULL)
  OR EXISTS (SELECT 1 FROM "supplier_products" WHERE "currency" <> 'VND')
  OR EXISTS (SELECT 1 FROM "supplier_price_history" WHERE "currency" <> 'VND')
  OR EXISTS (SELECT 1 FROM "quotes" WHERE "currency" <> 'VND')
  OR EXISTS (SELECT 1 FROM "purchase_orders" WHERE "currency" <> 'VND')
  OR EXISTS (SELECT 1 FROM "forecast_results" WHERE "cost_currency" <> 'VND' AND "expected_cost_vnd" IS NOT NULL)
  OR EXISTS (SELECT 1 FROM "extraction_drafts" WHERE COALESCE("validated_json"->>'currency', 'VND') <> 'VND')
  THEN RAISE EXCEPTION 'there are amounts in currencies other than VND: rolling back would misread them'; END IF;
  IF EXISTS (SELECT 1 FROM "suppliers" WHERE "preferred_channel" = 'EMAIL')
  THEN RAISE EXCEPTION 'some suppliers use the EMAIL channel, which older code does not know'; END IF;
END $$;
DROP TRIGGER "purchase_orders_currency_frozen" ON "purchase_orders";
DROP FUNCTION "order_currency_frozen"();
DROP TRIGGER "quotes_currency_immutable" ON "quotes";
DROP FUNCTION "quote_currency_immutable"();
DROP TABLE "fx_snapshots";
DROP TABLE "exchange_rates";
ALTER TABLE "suppliers" DROP COLUMN "country", DROP COLUMN "currency", DROP COLUMN "language", DROP COLUMN "email", DROP COLUMN "incoterm";
ALTER TABLE "purchase_orders" DROP CONSTRAINT "purchase_orders_currency_format";
ALTER TABLE "forecast_results" DROP COLUMN "cost_currency";
ALTER TABLE "quotes" DROP COLUMN "currency";
ALTER TABLE "supplier_price_history" DROP COLUMN "currency";
ALTER TABLE "supplier_products" DROP COLUMN "currency";
ALTER TABLE "products" DROP COLUMN "price_currency";
ALTER TABLE "stores" DROP COLUMN "country", DROP COLUMN "locale", DROP COLUMN "currency", DROP COLUMN "unit_system";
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
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261225120000_global_currency';
