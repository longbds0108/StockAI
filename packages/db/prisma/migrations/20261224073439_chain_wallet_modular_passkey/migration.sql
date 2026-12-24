/*
  Warnings:

  - Added the required column `credential_id` to the `chain_wallet_refs` table without a default value. This is not possible if the table is not empty.
  - Added the required column `public_key` to the `chain_wallet_refs` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "chain_wallet_refs" ADD COLUMN     "credential_id" TEXT NOT NULL,
ADD COLUMN     "public_key" TEXT NOT NULL;

-- The owner wallet is now a Circle Modular Wallet (MSCA) owned by a passkey; the PIN-based
-- user-controlled wallet was dropped before any row existed.
ALTER TABLE "chain_wallet_refs"
  DROP CONSTRAINT "chain_wallet_refs_provider_known",
  DROP CONSTRAINT "chain_wallet_refs_account_type_known",
  DROP CONSTRAINT "chain_wallet_refs_wallet_id_not_blank";
ALTER TABLE "chain_wallet_refs"
  ADD CONSTRAINT "chain_wallet_refs_provider_known" CHECK ("provider" IN ('CIRCLE_MODULAR')),
  ADD CONSTRAINT "chain_wallet_refs_account_type_known" CHECK ("account_type" IN ('MSCA')),
  ADD CONSTRAINT "chain_wallet_refs_wallet_id_not_blank" CHECK (length(trim("provider_wallet_id")) > 0),
  ADD CONSTRAINT "chain_wallet_refs_credential_id_format" CHECK ("credential_id" ~ '^[A-Za-z0-9_-]{16,1024}$'),
  ADD CONSTRAINT "chain_wallet_refs_public_key_format" CHECK ("public_key" ~ '^0x[0-9a-f]{128}$');
