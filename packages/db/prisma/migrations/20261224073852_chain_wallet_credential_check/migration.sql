-- Postgres caps regex repetition counts at 255: express the 16..1024 length separately.
ALTER TABLE "chain_wallet_refs" DROP CONSTRAINT "chain_wallet_refs_credential_id_format";
ALTER TABLE "chain_wallet_refs"
  ADD CONSTRAINT "chain_wallet_refs_credential_id_format"
  CHECK ("credential_id" ~ '^[A-Za-z0-9_-]+$' AND length("credential_id") BETWEEN 16 AND 1024);
