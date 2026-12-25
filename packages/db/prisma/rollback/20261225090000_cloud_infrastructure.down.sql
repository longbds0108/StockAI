-- Reverts 20261225090000_cloud_infrastructure. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy application code from before M3.1 first: M3.1 code needs these tables.
-- Refuses while a file upload is still open, so no object can lose its only record.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "storage_uploads" WHERE "status" IN ('PENDING', 'DELETING')) THEN
    RAISE EXCEPTION 'storage_uploads has open rows: let the worker finish cleanup before rolling back';
  END IF;
END $$;
DROP TABLE "worker_heartbeats";
DROP TABLE "storage_uploads";
DROP TABLE "rate_limits";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261225090000_cloud_infrastructure';
