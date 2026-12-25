-- The database role of the payment worker (ADR-006), only for environments that pay on Arc Testnet. Run it after roles.sql,
-- over the DIRECT connection, as the role that owns the tables. Safe to run again; it then sets a new password.
--   packages/db/scripts/setup-payments.sh does this and makes the password.
--
-- stockai_payments  vaults, chain operations and events; no documents, forecasts, prices, people or budget
\set QUIET on
SELECT 'CREATE ROLE stockai_payments LOGIN NOINHERIT' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockai_payments') \gexec
ALTER ROLE stockai_payments PASSWORD :'payments_password';

GRANT USAGE ON SCHEMA public TO stockai_payments;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM stockai_payments;
GRANT SELECT ON stores, purchase_orders, escrow_terms, supplier_wallets, chain_vaults, chain_operations, chain_events, escrow_orders, worker_heartbeats, outbox_jobs TO stockai_payments;
GRANT INSERT ON chain_vaults, chain_events, escrow_orders, chain_operations, audit_events, worker_heartbeats, outbox_jobs TO stockai_payments;
GRANT UPDATE ON escrow_orders, chain_operations, worker_heartbeats, outbox_jobs TO stockai_payments;
GRANT UPDATE (next_block, state, synced_block, synced_at, executor) ON chain_vaults TO stockai_payments;
GRANT UPDATE (allowed_on_chain) ON supplier_wallets TO stockai_payments;
