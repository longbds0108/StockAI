-- Least-privilege database roles (ADR-004). Run once per environment AFTER the first migration, over the DIRECT
-- connection, as the role that owns the tables (on Neon: the role that runs the migrations). Safe to run again.
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -v web_password=… -v worker_password=… -f packages/db/prisma/roles.sql
-- Generate each password with `openssl rand -hex 32` and keep it only in the Vercel / Railway variables.
--
-- stockai_web     reads and writes application rows; cannot change the schema or rewrite the audit log and ledger
-- stockai_worker  only the tables OCR, forecasts and housekeeping use; no users, sessions, memberships or orders writes
-- The payment worker has a third role: roles-payments.sql.
\set QUIET on
SELECT format('CREATE ROLE %I LOGIN NOINHERIT', r) FROM unnest(ARRAY['stockai_web', 'stockai_worker']) r
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec
ALTER ROLE stockai_web PASSWORD :'web_password';
ALTER ROLE stockai_worker PASSWORD :'worker_password';

-- grants: migrate-neon.sh runs everything from here on again after each migration
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO stockai_web, stockai_worker;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM stockai_web, stockai_worker;

-- web: every application table, but not Prisma's migration history
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO stockai_web;
REVOKE ALL ON _prisma_migrations FROM stockai_web;
-- append-only history: stock movements, amounts, costs, the audit trail and exchange rates can be added, never edited
REVOKE UPDATE, DELETE ON audit_events, inventory_movements, exchange_rates, fx_snapshots, sale_amounts, inventory_cost_entries, order_payment_entries, chain_events, escrow_terms, order_escrow_terms, supplier_change_requests FROM stockai_web;
REVOKE DELETE ON chain_operations, chain_vaults, owner_wallets, escrow_orders, supplier_wallets, supplier_wallet_requests, resolver_links, store_invitations FROM stockai_web;
-- findings of the stock check are written by the worker only
REVOKE INSERT, UPDATE, DELETE ON stock_mismatches FROM stockai_web;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO stockai_web;
-- tables added by later migrations, when they run as this same role
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO stockai_web;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO stockai_web;

-- worker
GRANT SELECT ON stores, products, inventory_balances, inventory_movements, inventory_counts, daily_sales,
  purchase_orders, purchase_order_lines TO stockai_worker;
-- one column of stores: publishing a forecast locks the row, and triggers count data changes in it
GRANT UPDATE (data_revision) ON stores TO stockai_worker;
GRANT SELECT, INSERT, UPDATE ON outbox_jobs, forecast_runs, forecast_results, worker_heartbeats, stock_mismatches TO stockai_worker;
GRANT SELECT, UPDATE ON documents, storage_uploads TO stockai_worker;
GRANT SELECT, INSERT ON extraction_drafts TO stockai_worker;
GRANT INSERT ON audit_events TO stockai_worker;
GRANT SELECT, DELETE ON rate_limits TO stockai_worker;
GRANT DELETE ON worker_heartbeats TO stockai_worker;
