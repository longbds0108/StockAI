-- Links for the resolver, like supplier_links: a random token of which only the hash is stored, with an end and a revocation.
-- Only adds. The earlier links were computed from the dispute and stop working with the application that reads this table.
CREATE TABLE "resolver_links" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "dispute_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resolver_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "resolver_links_token_hash_hex" CHECK ("token_hash" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "resolver_links_token_hash_key" ON "resolver_links"("token_hash");
CREATE INDEX "resolver_links_store_id_dispute_id_idx" ON "resolver_links"("store_id", "dispute_id");
-- a new link replaces the one before
CREATE UNIQUE INDEX "resolver_links_one_live" ON "resolver_links"("dispute_id") WHERE "revoked_at" IS NULL;
ALTER TABLE "resolver_links"
  ADD CONSTRAINT "resolver_links_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "resolver_links_dispute_id_store_id_fkey" FOREIGN KEY ("dispute_id", "store_id") REFERENCES "disputes"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
