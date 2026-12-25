-- Temporary read-only role for check-production.sh. The script fills in the password and the end time, copies this text,
-- and the owner runs it in Neon's SQL Editor. readonly-role-drop.sql removes the role again.
-- Columns, not tables: no name, e-mail address, phone number, note, reason or amount of a sale can be read with it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockai_readonly') THEN CREATE ROLE stockai_readonly NOINHERIT; END IF;
END $$;
ALTER ROLE stockai_readonly LOGIN NOINHERIT CONNECTION LIMIT 3 PASSWORD '__PASSWORD__' VALID UNTIL '__UNTIL__';
ALTER ROLE stockai_readonly SET default_transaction_read_only = 'on';
ALTER ROLE stockai_readonly SET statement_timeout = '30s';
ALTER ROLE stockai_readonly SET lock_timeout = '2s';
ALTER ROLE stockai_readonly SET idle_in_transaction_session_timeout = '30s';
GRANT USAGE ON SCHEMA public TO stockai_readonly;
GRANT SELECT (migration_name, checksum, finished_at, rolled_back_at) ON _prisma_migrations TO stockai_readonly;
GRANT SELECT (version, jobs, jobs_done, jobs_failed, started_at, last_seen_at) ON worker_heartbeats TO stockai_readonly;
GRANT SELECT (status, due_at) ON outbox_jobs TO stockai_readonly;
GRANT SELECT (currency) ON stores TO stockai_readonly;
GRANT SELECT (id, store_id, product_id, type, delta, corrects_id, created_at) ON inventory_movements TO stockai_readonly;
GRANT SELECT (store_id, product_id, movement_id, created_at) ON inventory_counts TO stockai_readonly;
GRANT SELECT (store_id, product_id, on_hand) ON inventory_balances TO stockai_readonly;
GRANT SELECT (store_id, product_id, seq, qty, value_minor) ON inventory_costs TO stockai_readonly;
GRANT SELECT (id, store_id, product_id, seq, qty_after, value_after) ON inventory_cost_entries TO stockai_readonly;
