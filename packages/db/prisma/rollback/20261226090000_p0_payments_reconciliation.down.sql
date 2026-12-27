-- Reverts 20261226090000_p0_payments_reconciliation. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy the previous application code first; it does not use these tables. Orders, stock and sales are not touched.
-- Payments that people recorded exist only here, so the script refuses while there are any. To roll back anyway, back
-- them up first, then run it with:  -v ON_ERROR_STOP=1 -c "SET stockai.discard_payments = 'yes'"
DO $$
BEGIN
  IF COALESCE(current_setting('stockai.discard_payments', true), '') <> 'yes' AND EXISTS (SELECT 1 FROM "order_payment_entries")
  THEN RAISE EXCEPTION 'payments recorded by people would be lost: back up order_payment_entries first'; END IF;
END $$;
DROP TABLE "stock_mismatches";
DROP TABLE "order_payment_entries";
DELETE FROM "outbox_jobs" WHERE "type" = 'STOCK_RECONCILE';
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261226090000_p0_payments_reconciliation';
