-- Global-ready currencies and regions (ADR-005). Additive only: no amount is changed, converted or moved.
-- Rollback: packages/db/prisma/rollback/20261225120000_global_currency.down.sql
--
-- Every existing row is VND, whole dong. VND has no minor digits, so an existing amount already is a count of minor
-- units. The amount columns keep their names (*_vnd) so that the release before this one keeps working on the new
-- schema; from now on they hold minor units of the currency in the same row, and the application reads them as *Minor.
-- Column defaults are the values the previous release assumes. The application always sets them explicitly.

-- 1. Stores: country, locale, reference currency, units
ALTER TABLE "stores"
  ADD COLUMN "country" CHAR(2) DEFAULT 'VN',
  ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'vi-VN',
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'VND',
  ADD COLUMN "unit_system" TEXT NOT NULL DEFAULT 'METRIC',
  ADD CONSTRAINT "stores_country_format" CHECK ("country" IS NULL OR "country" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "stores_locale_format" CHECK ("locale" ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  ADD CONSTRAINT "stores_currency_format" CHECK ("currency" ~ '^[A-Z]{3,5}$'),
  ADD CONSTRAINT "stores_unit_system_check" CHECK ("unit_system" IN ('METRIC', 'US'));

-- 2. The currency next to every amount
ALTER TABLE "products" ADD COLUMN "price_currency" TEXT NOT NULL DEFAULT 'VND',
  ADD CONSTRAINT "products_price_currency_format" CHECK ("price_currency" ~ '^[A-Z]{3,5}$');
ALTER TABLE "supplier_products" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'VND',
  ADD CONSTRAINT "supplier_products_currency_format" CHECK ("currency" ~ '^[A-Z]{3,5}$');
ALTER TABLE "supplier_price_history" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'VND',
  ADD CONSTRAINT "supplier_price_history_currency_format" CHECK ("currency" ~ '^[A-Z]{3,5}$');
ALTER TABLE "quotes" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'VND',
  ADD CONSTRAINT "quotes_currency_format" CHECK ("currency" ~ '^[A-Z]{3,5}$');
ALTER TABLE "forecast_results" ADD COLUMN "cost_currency" TEXT NOT NULL DEFAULT 'VND',
  ADD CONSTRAINT "forecast_results_cost_currency_format" CHECK ("cost_currency" ~ '^[A-Z]{3,5}$');
-- purchase_orders.currency exists since M3 (always 'VND' until now)
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_currency_format" CHECK ("currency" ~ '^[A-Z]{3,5}$');

COMMENT ON COLUMN "products"."price_vnd" IS 'minor units of price_currency (ADR-005)';
COMMENT ON COLUMN "supplier_products"."unit_price_vnd" IS 'minor units of currency (ADR-005)';
COMMENT ON COLUMN "supplier_price_history"."unit_price_vnd" IS 'minor units of currency (ADR-005)';
COMMENT ON COLUMN "quotes"."shipping_fee_vnd" IS 'minor units of currency (ADR-005)';
COMMENT ON COLUMN "quote_lines"."unit_price_vnd" IS 'minor units of quotes.currency (ADR-005)';
COMMENT ON COLUMN "purchase_orders"."subtotal_vnd" IS 'minor units of currency (ADR-005)';
COMMENT ON COLUMN "purchase_orders"."shipping_fee_vnd" IS 'minor units of currency (ADR-005)';
COMMENT ON COLUMN "purchase_orders"."total_vnd" IS 'minor units of currency (ADR-005)';
COMMENT ON COLUMN "purchase_order_lines"."unit_price_vnd" IS 'minor units of purchase_orders.currency (ADR-005)';
COMMENT ON COLUMN "purchase_order_lines"."line_total_vnd" IS 'minor units of purchase_orders.currency (ADR-005)';
COMMENT ON COLUMN "forecast_results"."expected_cost_vnd" IS 'minor units of cost_currency (ADR-005)';

-- 3. A quote's currency never changes: an amount without its original currency is meaningless
CREATE FUNCTION "quote_currency_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."currency" IS DISTINCT FROM OLD."currency" THEN
    RAISE EXCEPTION 'the currency of a quote cannot change' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "quotes_currency_immutable" BEFORE UPDATE ON "quotes"
  FOR EACH ROW EXECUTE FUNCTION "quote_currency_immutable"();

-- an order's currency can follow another quote while it is a draft; after that it is fixed, like its amounts
CREATE FUNCTION "order_currency_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."currency" IS DISTINCT FROM OLD."currency" AND OLD."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'the currency of order % cannot change after it is submitted', OLD."number" USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "purchase_orders_currency_frozen" BEFORE UPDATE ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION "order_currency_frozen"();

-- 4. Suppliers in other countries. Unknown stays NULL: nothing is guessed for existing suppliers.
ALTER TYPE "ContactChannel" ADD VALUE IF NOT EXISTS 'EMAIL';
ALTER TABLE "suppliers"
  ADD COLUMN "country" CHAR(2),
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "language" TEXT,
  ADD COLUMN "email" TEXT,
  ADD COLUMN "incoterm" TEXT,
  ADD CONSTRAINT "suppliers_country_format" CHECK ("country" IS NULL OR "country" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "suppliers_currency_format" CHECK ("currency" IS NULL OR "currency" ~ '^[A-Z]{3,5}$'),
  ADD CONSTRAINT "suppliers_language_format" CHECK ("language" IS NULL OR "language" ~ '^[a-z]{2}$'),
  ADD CONSTRAINT "suppliers_incoterm_check" CHECK ("incoterm" IS NULL OR "incoterm" IN ('EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'));

-- 5. Exchange rate history: market data, not store data. Append-only.
CREATE TABLE "exchange_rates" (
  "id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "base" TEXT NOT NULL,
  "quote" TEXT NOT NULL,
  -- units of quote per one unit of base
  "rate" DECIMAL(33,18) NOT NULL,
  -- the time the provider says the rate is for, and the time we read it
  "as_of" TIMESTAMPTZ(6) NOT NULL,
  "fetched_at" TIMESTAMPTZ(6) NOT NULL,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "exchange_rates_rate_positive" CHECK ("rate" > 0 AND "rate" < 'Infinity'::numeric),
  CONSTRAINT "exchange_rates_pair" CHECK ("base" <> "quote" AND "base" ~ '^[A-Z]{3,5}$' AND "quote" ~ '^[A-Z]{3,5}$')
);
CREATE UNIQUE INDEX "exchange_rates_provider_base_quote_as_of_key" ON "exchange_rates"("provider", "base", "quote", "as_of");
CREATE INDEX "exchange_rates_base_quote_as_of_idx" ON "exchange_rates"("base", "quote", "as_of" DESC);
CREATE TRIGGER "exchange_rates_append_only" BEFORE UPDATE OR DELETE ON "exchange_rates"
  FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();

-- 6. The rate that applied when a quote was confirmed or an order was submitted or approved. For information and for
-- the books: a snapshot never replaces the original amount and is never a payment instruction. Append-only.
CREATE TABLE "fx_snapshots" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "subject_type" TEXT NOT NULL,
  "subject_id" UUID NOT NULL,
  "subject_revision" INTEGER NOT NULL,
  "event" TEXT NOT NULL,
  "from_currency" TEXT NOT NULL,
  "to_currency" TEXT NOT NULL,
  "from_minor" BIGINT NOT NULL,
  "to_minor" BIGINT NOT NULL,
  "rate" DECIMAL(33,18) NOT NULL,
  "provider" TEXT NOT NULL,
  "as_of" TIMESTAMPTZ(6) NOT NULL,
  -- true when the rate assumes 1 USDC = 1 USD (a peg, not a market price)
  "assumes_peg" BOOLEAN NOT NULL DEFAULT false,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fx_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fx_snapshots_subject_check" CHECK ("subject_type" IN ('QUOTE', 'ORDER')),
  CONSTRAINT "fx_snapshots_event_check" CHECK ("event" IN ('CONFIRMED', 'SUBMITTED', 'APPROVED')),
  CONSTRAINT "fx_snapshots_amounts" CHECK ("from_minor" >= 0 AND "to_minor" >= 0 AND "rate" > 0 AND "from_currency" <> "to_currency")
);
ALTER TABLE "fx_snapshots" ADD CONSTRAINT "fx_snapshots_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "fx_snapshots_subject_key" ON "fx_snapshots"("subject_type", "subject_id", "subject_revision", "event", "to_currency");
CREATE INDEX "fx_snapshots_store_id_subject_id_idx" ON "fx_snapshots"("store_id", "subject_id");
CREATE TRIGGER "fx_snapshots_append_only" BEFORE UPDATE OR DELETE ON "fx_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "append_only_rows"();

-- 7. Escrow terms lock the currency too
CREATE OR REPLACE FUNCTION "order_escrow_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "order_escrow_terms" t WHERE t."order_id" = OLD."id") AND (
       NEW."supplier_id" IS DISTINCT FROM OLD."supplier_id"
    OR NEW."quote_id" IS DISTINCT FROM OLD."quote_id"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."subtotal_vnd" IS DISTINCT FROM OLD."subtotal_vnd"
    OR NEW."shipping_fee_vnd" IS DISTINCT FROM OLD."shipping_fee_vnd"
    OR NEW."total_vnd" IS DISTINCT FROM OLD."total_vnd") THEN
    RAISE EXCEPTION 'order % is locked by escrow terms; its parties and amounts cannot change', OLD."number" USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
