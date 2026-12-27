-- Reverts 20261226150000_email_wallet. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy the earlier application first. Refuses once a store has an owner wallet: the earlier version cannot open it.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "owner_wallets")
  THEN RAISE EXCEPTION 'there are owner wallets that only this version can open: set ENABLE_ARC_TESTNET=false instead'; END IF;
END $$;
DROP TABLE "owner_wallets";
ALTER TABLE "chain_operations" DROP COLUMN "circle_challenge_id";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261226150000_email_wallet';
