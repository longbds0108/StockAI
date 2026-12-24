-- CreateEnum
CREATE TYPE "WalletRole" AS ENUM ('OWNER');

-- CreateTable
CREATE TABLE "chain_wallet_refs" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "WalletRole" NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_wallet_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "account_type" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "chain_wallet_refs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chain_wallet_refs_user_id_idx" ON "chain_wallet_refs"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "chain_wallet_refs_store_id_role_key" ON "chain_wallet_refs"("store_id", "role");

-- AddForeignKey
ALTER TABLE "chain_wallet_refs" ADD CONSTRAINT "chain_wallet_refs_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chain_wallet_refs" ADD CONSTRAINT "chain_wallet_refs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written guards: Arc Testnet only, a well-formed EVM address, known provider/account types.
ALTER TABLE "chain_wallet_refs"
  ADD CONSTRAINT "chain_wallet_refs_arc_testnet_only" CHECK ("chain_id" = 5042002),
  ADD CONSTRAINT "chain_wallet_refs_address_format" CHECK ("address" ~ '^0x[0-9a-fA-F]{40}$'),
  ADD CONSTRAINT "chain_wallet_refs_provider_known" CHECK ("provider" IN ('CIRCLE_USER_CONTROLLED')),
  ADD CONSTRAINT "chain_wallet_refs_account_type_known" CHECK ("account_type" IN ('SCA', 'EOA')),
  ADD CONSTRAINT "chain_wallet_refs_wallet_id_not_blank" CHECK (length(trim("provider_wallet_id")) > 0);
