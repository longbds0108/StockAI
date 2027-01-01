-- Reverts 20270101090000_store_invitations. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy the earlier application first. Whoever accepted stays a member; invitations without an answer are lost and have to
-- be made again. But the earlier application puts people into a store without asking them.
DROP TABLE "store_invitations";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20270101090000_store_invitations';
