-- MVP completion: USDC defaults (ADR-008), purchasing budget, quote sources, supplier change requests, and the tables
-- behind the Arc Testnet vault (ADR-006 section 8).
-- Additive: no existing amount, currency or row is rewritten.
-- Rollback: packages/db/prisma/rollback/20261226120000_usdc_budget_chain.down.sql

-- 1. New rows count in USDC and start in English. The application writes these fields itself; the defaults only agree with it.
ALTER TABLE "stores" ALTER COLUMN "currency" SET DEFAULT 'USDC', ALTER COLUMN "locale" SET DEFAULT 'en',
  ALTER COLUMN "timezone" SET DEFAULT 'UTC', ALTER COLUMN "country" DROP DEFAULT;
ALTER TABLE "products" ALTER COLUMN "price_currency" SET DEFAULT 'USDC';
ALTER TABLE "quotes" ALTER COLUMN "currency" SET DEFAULT 'USDC';
ALTER TABLE "purchase_orders" ALTER COLUMN "currency" SET DEFAULT 'USDC';
ALTER TABLE "supplier_products" ALTER COLUMN "currency" SET DEFAULT 'USDC';
ALTER TABLE "supplier_price_history" ALTER COLUMN "currency" SET DEFAULT 'USDC';
ALTER TABLE "forecast_results" ALTER COLUMN "cost_currency" SET DEFAULT 'USDC';

-- 2. Hours after which the count of a fast-selling product is old (specification 5.3)
ALTER TABLE "stores" ADD COLUMN "stale_count_hours" INTEGER NOT NULL DEFAULT 48,
  ADD CONSTRAINT "stores_stale_count_hours_range" CHECK ("stale_count_hours" BETWEEN 24 AND 720);

-- 3. Minimum and maximum stock change the suggestion too. The application counts a change of them as a new input
-- (updateProduct); the trigger function for the other settings stays as it is.

-- 4. When a person signed in: approving an order asks for a recent sign-in. Sessions from before count from now on.
ALTER TABLE "sessions" ADD COLUMN "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- 5. The purchasing budget: what the owner says is available and what stays untouched. An estimate, not a bank balance.
CREATE TABLE "store_budgets" (
  "store_id" UUID NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USDC',
  "available_minor" BIGINT NOT NULL,
  "reserve_minor" BIGINT NOT NULL DEFAULT 0,
  "note" TEXT,
  "as_of" TIMESTAMPTZ(6) NOT NULL,
  "updated_by" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "store_budgets_pkey" PRIMARY KEY ("store_id"),
  CONSTRAINT "store_budgets_usdc" CHECK ("currency" = 'USDC'),
  CONSTRAINT "store_budgets_amounts" CHECK ("available_minor" >= 0 AND "reserve_minor" >= 0)
);
ALTER TABLE "store_budgets" ADD CONSTRAINT "store_budgets_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 6. Where a draft quote came from
ALTER TABLE "quotes" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN "source_document_id" UUID,
  ADD CONSTRAINT "quotes_source_check" CHECK ("source" IN ('MANUAL', 'MESSAGE', 'DOCUMENT') AND ("source" = 'DOCUMENT') = ("source_document_id" IS NOT NULL)),
  ADD CONSTRAINT "quotes_source_document_id_store_id_fkey" FOREIGN KEY ("source_document_id", "store_id") REFERENCES "documents"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 7. A supplier may ask for a change through the order link. It changes nothing by itself, and a final answer may follow.
CREATE TABLE "supplier_change_requests" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "link_id" UUID NOT NULL,
  "note" TEXT,
  "proposal" JSONB NOT NULL,
  "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_change_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "supplier_change_requests_link_id_key" ON "supplier_change_requests"("link_id");
CREATE INDEX "supplier_change_requests_order_id_revision_idx" ON "supplier_change_requests"("order_id", "revision");
ALTER TABLE "supplier_change_requests"
  ADD CONSTRAINT "supplier_change_requests_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "supplier_change_requests_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "supplier_change_requests_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "supplier_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "supplier_change_requests_append_only" BEFORE UPDATE OR DELETE ON "supplier_change_requests" FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();

-- 8. Merchant vaults on Arc Testnet. One per store. Balances are a copy read from the chain at synced_block.
CREATE TABLE "chain_vaults" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "address" TEXT NOT NULL,
  "factory" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "executor" TEXT NOT NULL,
  "resolver" TEXT NOT NULL,
  "deployment_tx" CHAR(66) NOT NULL,
  "deploy_block" BIGINT NOT NULL,
  -- the indexer has stored every event before this block
  "next_block" BIGINT NOT NULL,
  "state" JSONB,
  "synced_block" BIGINT,
  "synced_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chain_vaults_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chain_vaults_arc_testnet" CHECK ("chain_id" = 5042002),
  CONSTRAINT "chain_vaults_addresses" CHECK ("address" ~ '^0x[0-9a-f]{40}$' AND "factory" ~ '^0x[0-9a-f]{40}$' AND "owner" ~ '^0x[0-9a-f]{40}$' AND "executor" ~ '^0x[0-9a-f]{40}$' AND "resolver" ~ '^0x[0-9a-f]{40}$'),
  CONSTRAINT "chain_vaults_blocks" CHECK ("deploy_block" >= 0 AND "next_block" >= "deploy_block")
);
CREATE UNIQUE INDEX "chain_vaults_store_id_key" ON "chain_vaults"("store_id");
CREATE UNIQUE INDEX "chain_vaults_chain_id_address_key" ON "chain_vaults"("chain_id", "address");
CREATE UNIQUE INDEX "chain_vaults_id_store_id_key" ON "chain_vaults"("id", "store_id");
ALTER TABLE "chain_vaults" ADD CONSTRAINT "chain_vaults_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 9. The supplier proves the payout address with a signature, through a link of its own
CREATE TABLE "supplier_wallet_requests" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "nonce" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_wallet_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "supplier_wallet_requests_token_hash_key" ON "supplier_wallet_requests"("token_hash");
CREATE INDEX "supplier_wallet_requests_store_id_supplier_id_idx" ON "supplier_wallet_requests"("store_id", "supplier_id");
ALTER TABLE "supplier_wallet_requests"
  ADD CONSTRAINT "supplier_wallet_requests_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "supplier_wallet_requests_supplier_id_store_id_fkey" FOREIGN KEY ("supplier_id", "store_id") REFERENCES "suppliers"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_wallets" ADD COLUMN "signed_message" TEXT, ADD COLUMN "signature" TEXT,
  -- a copy of the vault's list of allowed suppliers
  ADD COLUMN "allowed_on_chain" BOOLEAN NOT NULL DEFAULT false;

-- 10. What the owner signs when an order is paid: the vault, the on-chain order and the exact hash. One row per attempt,
-- because an authorization that was revoked or ran out can be followed by a new one: another salt, another on-chain id.
-- order_escrow_terms was the draft of this table (M3). It was never written and stays as it is.
CREATE TABLE "escrow_terms" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "order_number" TEXT NOT NULL,
  "order_revision" INTEGER NOT NULL,
  "content_hash" CHAR(64) NOT NULL,
  "buyer_wallet" TEXT NOT NULL,
  "supplier_wallet_id" UUID NOT NULL,
  "payment_asset" TEXT NOT NULL,
  "payment_decimals" INTEGER NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "payment_amount_units" BIGINT NOT NULL,
  "vault_id" UUID NOT NULL,
  "chain_order_id" CHAR(66) NOT NULL,
  "salt" CHAR(66) NOT NULL,
  "terms_hash" CHAR(66) NOT NULL,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "authorization_expiry" TIMESTAMPTZ(6) NOT NULL,
  "confirmation_deadline" TIMESTAMPTZ(6) NOT NULL,
  "shipping_deadline" TIMESTAMPTZ(6) NOT NULL,
  "inspection_deadline" TIMESTAMPTZ(6) NOT NULL,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "escrow_terms_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "escrow_terms_revision_positive" CHECK ("order_revision" >= 1 AND "attempt" >= 1),
  CONSTRAINT "escrow_terms_content_hash_hex" CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "escrow_terms_buyer_wallet_format" CHECK ("buyer_wallet" ~ '^0x[0-9a-fA-F]{40}$'),
  CONSTRAINT "escrow_terms_asset_usdc" CHECK ("payment_asset" = 'USDC' AND "payment_decimals" = 6),
  CONSTRAINT "escrow_terms_chain_arc_testnet" CHECK ("chain_id" = 5042002),
  CONSTRAINT "escrow_terms_amount_positive" CHECK ("payment_amount_units" > 0),
  CONSTRAINT "escrow_terms_deadlines_ordered" CHECK ("authorization_expiry" <= "confirmation_deadline" AND "confirmation_deadline" < "shipping_deadline" AND "shipping_deadline" < "inspection_deadline")
);
CREATE UNIQUE INDEX "escrow_terms_order_id_order_revision_attempt_key" ON "escrow_terms"("order_id", "order_revision", "attempt");
CREATE UNIQUE INDEX "escrow_terms_chain_order_id_key" ON "escrow_terms"("chain_order_id");
CREATE UNIQUE INDEX "escrow_terms_id_store_id_key" ON "escrow_terms"("id", "store_id");
ALTER TABLE "escrow_terms"
  ADD CONSTRAINT "escrow_terms_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "escrow_terms_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "escrow_terms_supplier_wallet_id_store_id_fkey" FOREIGN KEY ("supplier_wallet_id", "store_id") REFERENCES "supplier_wallets"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "escrow_terms_vault_id_store_id_fkey" FOREIGN KEY ("vault_id", "store_id") REFERENCES "chain_vaults"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "escrow_terms_append_only" BEFORE UPDATE OR DELETE ON "escrow_terms" FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();
CREATE TRIGGER "escrow_terms_wallet_verified" BEFORE INSERT ON "escrow_terms" FOR EACH ROW EXECUTE FUNCTION "escrow_requires_verified_wallet"();
-- once they exist, the order's money, parties and lines cannot change (the same rule as for the draft table)
CREATE FUNCTION "order_escrow_terms_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "escrow_terms" t WHERE t."order_id" = OLD."id") AND
     (NEW."supplier_id", NEW."quote_id", NEW."currency", NEW."subtotal_vnd", NEW."shipping_fee_vnd", NEW."total_vnd")
     IS DISTINCT FROM (OLD."supplier_id", OLD."quote_id", OLD."currency", OLD."subtotal_vnd", OLD."shipping_fee_vnd", OLD."total_vnd") THEN
    RAISE EXCEPTION 'order % is locked by escrow terms; its parties and amounts cannot change', OLD."number" USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "purchase_orders_escrow_terms_locked" BEFORE UPDATE ON "purchase_orders" FOR EACH ROW EXECUTE FUNCTION "order_escrow_terms_locked"();
CREATE FUNCTION "order_line_escrow_terms_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_OP = 'DELETE' OR (NEW."product_id", NEW."qty_ordered", NEW."unit_price_vnd", NEW."line_total_vnd")
      IS DISTINCT FROM (OLD."product_id", OLD."qty_ordered", OLD."unit_price_vnd", OLD."line_total_vnd"))
     AND EXISTS (SELECT 1 FROM "escrow_terms" t WHERE t."order_id" = OLD."order_id") THEN
    RAISE EXCEPTION 'order lines are locked by escrow terms' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "purchase_order_lines_escrow_terms_locked" BEFORE UPDATE OR DELETE ON "purchase_order_lines" FOR EACH ROW EXECUTE FUNCTION "order_line_escrow_terms_locked"();

-- 11. The on-chain order as last read from the contract. The chain decides; this is a copy.
CREATE TABLE "escrow_orders" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "term_id" UUID NOT NULL,
  "state" TEXT NOT NULL,
  "amount_units" BIGINT NOT NULL,
  "released_units" BIGINT NOT NULL DEFAULT 0,
  "refunded_units" BIGINT NOT NULL DEFAULT 0,
  "disputed_at" TIMESTAMPTZ(6),
  "block_number" BIGINT NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "escrow_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "escrow_orders_state_check" CHECK ("state" IN ('Authorized', 'Funded', 'Confirmed', 'Shipped', 'Disputed', 'Settled', 'Refunded', 'PartiallySettled', 'Revoked')),
  CONSTRAINT "escrow_orders_amounts" CHECK ("amount_units" > 0 AND "released_units" >= 0 AND "refunded_units" >= 0 AND "released_units" + "refunded_units" <= "amount_units")
);
CREATE UNIQUE INDEX "escrow_orders_term_id_store_id_key" ON "escrow_orders"("term_id", "store_id");
CREATE INDEX "escrow_orders_store_id_order_id_idx" ON "escrow_orders"("store_id", "order_id");
ALTER TABLE "escrow_orders"
  ADD CONSTRAINT "escrow_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "escrow_orders_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "escrow_orders_term_id_store_id_fkey" FOREIGN KEY ("term_id", "store_id") REFERENCES "escrow_terms"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 12. One row per requested signature (owner) or executor transaction. What is asked for never changes after creation.
CREATE TABLE "chain_operations" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "vault_id" UUID,
  "order_id" UUID,
  "term_id" UUID,
  "kind" TEXT NOT NULL,
  "signer" TEXT NOT NULL,
  "signer_address" TEXT NOT NULL,
  "calls" JSONB NOT NULL,
  "summary" JSONB NOT NULL,
  "payload_hash" CHAR(64) NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'CREATED',
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "user_op_hash" CHAR(66),
  "circle_tx_id" TEXT,
  "provider_state" TEXT,
  "tx_hash" CHAR(66),
  "block_number" BIGINT,
  "last_error" TEXT,
  "submitted_at" TIMESTAMPTZ(6),
  "settled_at" TIMESTAMPTZ(6),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "chain_operations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chain_operations_signer_check" CHECK ("signer" IN ('OWNER', 'EXECUTOR') AND ("signer" = 'EXECUTOR') = ("kind" = 'FUND_ORDER')),
  CONSTRAINT "chain_operations_state_check" CHECK ("state" IN ('CREATED', 'SIGNING', 'SUBMITTED', 'CONFIRMED', 'CANCELED', 'FAILED', 'NEEDS_REVIEW')),
  CONSTRAINT "chain_operations_confirmed_has_tx" CHECK ("state" <> 'CONFIRMED' OR ("tx_hash" IS NOT NULL AND "block_number" IS NOT NULL)),
  CONSTRAINT "chain_operations_payload_hex" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "chain_operations_circle_tx_id_key" ON "chain_operations"("circle_tx_id");
CREATE UNIQUE INDEX "chain_operations_user_op_hash_key" ON "chain_operations"("user_op_hash");
CREATE INDEX "chain_operations_store_id_created_at_idx" ON "chain_operations"("store_id", "created_at" DESC);
CREATE INDEX "chain_operations_open_idx" ON "chain_operations"("state", "updated_at") WHERE "state" IN ('CREATED', 'SIGNING', 'SUBMITTED');
-- one attempt at a time: a second one waits until the first is known to have ended
CREATE UNIQUE INDEX "chain_operations_one_open" ON "chain_operations"("store_id", "kind", COALESCE("order_id", '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE "state" IN ('CREATED', 'SIGNING', 'SUBMITTED', 'NEEDS_REVIEW');
ALTER TABLE "chain_operations"
  ADD CONSTRAINT "chain_operations_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "chain_operations_vault_id_store_id_fkey" FOREIGN KEY ("vault_id", "store_id") REFERENCES "chain_vaults"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "chain_operations_order_id_store_id_fkey" FOREIGN KEY ("order_id", "store_id") REFERENCES "purchase_orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "chain_operations_term_id_store_id_fkey" FOREIGN KEY ("term_id", "store_id") REFERENCES "escrow_terms"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE OR REPLACE FUNCTION "chain_operation_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'chain operations are kept' USING ERRCODE = '42501'; END IF;
  IF (NEW."store_id", NEW."order_id", NEW."term_id", NEW."kind", NEW."signer", NEW."signer_address", NEW."calls", NEW."summary", NEW."payload_hash", NEW."attempt", NEW."created_by")
     IS DISTINCT FROM
     (OLD."store_id", OLD."order_id", OLD."term_id", OLD."kind", OLD."signer", OLD."signer_address", OLD."calls", OLD."summary", OLD."payload_hash", OLD."attempt", OLD."created_by") THEN
    RAISE EXCEPTION 'what a chain operation asks for cannot change' USING ERRCODE = '42501';
  END IF;
  IF OLD."state" IN ('CONFIRMED', 'CANCELED', 'FAILED') AND NEW."state" <> OLD."state" THEN
    RAISE EXCEPTION 'chain operation % has ended', OLD."id" USING ERRCODE = '42501';
  END IF;
  IF (OLD."user_op_hash" IS NOT NULL AND NEW."user_op_hash" IS DISTINCT FROM OLD."user_op_hash") OR (OLD."circle_tx_id" IS NOT NULL AND NEW."circle_tx_id" IS DISTINCT FROM OLD."circle_tx_id") THEN
    RAISE EXCEPTION 'the reference of a sent chain operation cannot change' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "chain_operations_frozen" BEFORE UPDATE OR DELETE ON "chain_operations" FOR EACH ROW EXECUTE FUNCTION "chain_operation_frozen"();

-- 13. Events of known vaults, exactly as the chain reported them. Append-only.
CREATE TABLE "chain_events" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "vault_id" UUID NOT NULL,
  "chain_id" INTEGER NOT NULL,
  "tx_hash" CHAR(66) NOT NULL,
  "log_index" INTEGER NOT NULL,
  "block_number" BIGINT NOT NULL,
  "block_time" TIMESTAMPTZ(6) NOT NULL,
  "event_name" TEXT NOT NULL,
  "chain_order_id" CHAR(66),
  "args" JSONB NOT NULL,
  "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chain_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chain_events_arc_testnet" CHECK ("chain_id" = 5042002)
);
CREATE UNIQUE INDEX "chain_events_chain_id_tx_hash_log_index_key" ON "chain_events"("chain_id", "tx_hash", "log_index");
CREATE INDEX "chain_events_store_id_block_number_log_index_idx" ON "chain_events"("store_id", "block_number" DESC, "log_index" DESC);
CREATE INDEX "chain_events_chain_order_id_idx" ON "chain_events"("chain_order_id");
ALTER TABLE "chain_events"
  ADD CONSTRAINT "chain_events_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "chain_events_vault_id_store_id_fkey" FOREIGN KEY ("vault_id", "store_id") REFERENCES "chain_vaults"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "chain_events_append_only" BEFORE UPDATE OR DELETE ON "chain_events" FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();

-- 14. Recovery of the owner's wallet must be registered and tried out before the first deposit (ADR-006 section 4.4)
ALTER TABLE "chain_wallet_refs" ADD COLUMN "recovery_address" TEXT, ADD COLUMN "recovery_registered_at" TIMESTAMPTZ(6),
  ADD COLUMN "recovery_tested_at" TIMESTAMPTZ(6);
