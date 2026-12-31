-- Reverts 20261231090000_resolver_links. Run with the owner role over the DIRECT connection, in one transaction:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Deploy the earlier application first. No business data is lost: the links stop working, and the audit log still says who
-- made and revoked them. But the earlier application opens its own links again, which have no end and cannot be revoked.
DROP TABLE "resolver_links";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261231090000_resolver_links';
