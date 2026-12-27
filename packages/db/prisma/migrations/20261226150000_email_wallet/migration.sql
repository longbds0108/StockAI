-- The owner's wallet is opened with a code sent by email (Circle user-controlled wallet), ADR-009.
-- Only adds. The table of the earlier passkey wallets (chain_wallet_refs) stays as it is and is no longer read.
CREATE TABLE "owner_wallets" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "circle_wallet_id" TEXT NOT NULL,
  "address" TEXT NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "account_type" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "owner_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "owner_wallets_arc_testnet_only" CHECK ("chain_id" = 5042002),
  CONSTRAINT "owner_wallets_plain_account" CHECK ("account_type" = 'EOA'),
  CONSTRAINT "owner_wallets_address_format" CHECK ("address" ~ '^0x[0-9a-f]{40}$'),
  CONSTRAINT "owner_wallets_wallet_id_not_blank" CHECK (length(trim("circle_wallet_id")) > 0)
);
-- one owner wallet per store; one person may use the same wallet in several stores
CREATE UNIQUE INDEX "owner_wallets_store_id_key" ON "owner_wallets"("store_id");
CREATE INDEX "owner_wallets_user_id_idx" ON "owner_wallets"("user_id");
CREATE INDEX "owner_wallets_address_idx" ON "owner_wallets"("address");
ALTER TABLE "owner_wallets"
  ADD CONSTRAINT "owner_wallets_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "owner_wallets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- the request at Circle that the owner confirms for one operation; it proves nothing about the chain
ALTER TABLE "chain_operations" ADD COLUMN "circle_challenge_id" TEXT;
CREATE UNIQUE INDEX "chain_operations_circle_challenge_id_key" ON "chain_operations"("circle_challenge_id");
