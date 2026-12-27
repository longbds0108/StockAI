-- Reverts 20261226120000_usdc_budget_chain. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy the earlier application first. Refuses once anything was asked from, or read from, the chain: those rows are
-- the only record that links an order to its money. Set ENABLE_ARC_TESTNET=false instead.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "chain_vaults") OR EXISTS (SELECT 1 FROM "chain_operations" WHERE "state" NOT IN ('CREATED', 'CANCELED'))
  THEN RAISE EXCEPTION 'there are vaults or sent chain operations: keep these tables and switch the feature off'; END IF;
  IF EXISTS (SELECT 1 FROM "supplier_change_requests")
  THEN RAISE EXCEPTION 'there are change requests from suppliers, which the earlier version cannot read'; END IF;
END $$;
DROP TABLE "chain_operations", "chain_events", "escrow_orders";
DROP FUNCTION "chain_operation_frozen"();
DROP TRIGGER "purchase_orders_escrow_terms_locked" ON "purchase_orders";
DROP TRIGGER "purchase_order_lines_escrow_terms_locked" ON "purchase_order_lines";
DROP FUNCTION "order_escrow_terms_locked"(), "order_line_escrow_terms_locked"();
DROP TABLE "escrow_terms";
DROP TABLE "chain_vaults", "supplier_wallet_requests", "store_budgets", "supplier_change_requests";
ALTER TABLE "supplier_wallets" DROP COLUMN "signed_message", DROP COLUMN "signature", DROP COLUMN "allowed_on_chain";
ALTER TABLE "chain_wallet_refs" DROP COLUMN "recovery_address", DROP COLUMN "recovery_registered_at", DROP COLUMN "recovery_tested_at";
ALTER TABLE "quotes" DROP CONSTRAINT "quotes_source_check", DROP COLUMN "source", DROP COLUMN "source_document_id";
ALTER TABLE "sessions" DROP COLUMN "created_at";
ALTER TABLE "stores" DROP COLUMN "stale_count_hours", ALTER COLUMN "currency" SET DEFAULT 'VND', ALTER COLUMN "locale" SET DEFAULT 'vi-VN',
  ALTER COLUMN "timezone" SET DEFAULT 'Asia/Ho_Chi_Minh', ALTER COLUMN "country" SET DEFAULT 'VN';
ALTER TABLE "products" ALTER COLUMN "price_currency" SET DEFAULT 'VND';
ALTER TABLE "quotes" ALTER COLUMN "currency" SET DEFAULT 'VND';
ALTER TABLE "purchase_orders" ALTER COLUMN "currency" SET DEFAULT 'VND';
ALTER TABLE "supplier_products" ALTER COLUMN "currency" SET DEFAULT 'VND';
ALTER TABLE "supplier_price_history" ALTER COLUMN "currency" SET DEFAULT 'VND';
ALTER TABLE "forecast_results" ALTER COLUMN "cost_currency" SET DEFAULT 'VND';
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261226120000_usdc_budget_chain';
