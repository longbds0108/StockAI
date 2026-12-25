-- Read-only checks of the production database, run by check-production.sh as stockai_readonly. Prints name|value lines:
-- counts, versions and times, plus the ids of products whose stock a person should count again. No names, e-mail addresses
-- or amounts. Variables: local_migrations = [{"name": …, "sha": …}] of the checked-out commit.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';
SET LOCAL idle_in_transaction_session_timeout = '30s';
SELECT current_setting('server_version_num')::int >= 170000 AS has_total_limit \gset
\if :has_total_limit
SET LOCAL transaction_timeout = '120s';
\endif
SET LOCAL TimeZone = 'UTC';
SET LOCAL search_path = public;
SELECT 'read_only|' || current_setting('transaction_read_only');
SELECT 'server|PostgreSQL ' || current_setting('server_version');
SELECT 'time|' || to_char(now(), 'YYYY-MM-DD HH24:MI:SS') || ' UTC';

-- upper and lower case of Vietnamese letters: the product search relies on it
SELECT 'text_search_wrong|' || CASE WHEN 'CÀ PHÊ' ILIKE '%cà phê%' THEN 0 ELSE 1 END;

-- migrations
WITH l AS (SELECT * FROM jsonb_to_recordset(:'local_migrations'::jsonb) AS x(name text, sha text)),
     p AS (SELECT migration_name AS name, checksum AS sha, finished_at, rolled_back_at FROM _prisma_migrations)
SELECT 'migrations_applied|' || (SELECT count(DISTINCT name) FROM p WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)
UNION ALL SELECT 'migrations_expected|' || (SELECT count(*) FROM l)
UNION ALL SELECT 'migrations_unfinished|' || (SELECT count(*) FROM p WHERE finished_at IS NULL AND rolled_back_at IS NULL)
UNION ALL SELECT 'migrations_missing|' || (SELECT count(*) FROM l WHERE NOT EXISTS (SELECT 1 FROM p WHERE p.name = l.name AND finished_at IS NOT NULL AND rolled_back_at IS NULL))
UNION ALL SELECT 'migrations_unknown|' || (SELECT count(*) FROM p WHERE rolled_back_at IS NULL AND NOT EXISTS (SELECT 1 FROM l WHERE l.name = p.name))
UNION ALL SELECT 'migrations_changed|' || (SELECT count(*) FROM p JOIN l USING (name) WHERE rolled_back_at IS NULL AND p.sha <> l.sha)
UNION ALL SELECT 'migration_last|' || coalesce((SELECT name || ' ' || to_char(finished_at, 'YYYY-MM-DD HH24:MI') || ' UTC' FROM p WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1), 'none');

-- what the last migration must have created, and the protection of the history
SELECT 'objects_missing|' || count(*) FILTER (WHERE NOT ok) FROM (VALUES
  (to_regclass('public.sale_amounts') IS NOT NULL), (to_regclass('public.inventory_cost_entries') IS NOT NULL), (to_regclass('public.inventory_costs') IS NOT NULL),
  (to_regclass('public.inventory_movements_store_id_type_happened_at_idx') IS NOT NULL),
  (EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.products') AND attname = 'price_since' AND NOT attisdropped))) v(ok);
SELECT 'triggers_missing|' || count(*) FROM unnest(ARRAY['inventory_movements_no_update_delete', 'inventory_movements_no_truncate', 'inventory_counts_no_update_delete',
  'inventory_counts_no_truncate', 'audit_events_no_update_delete', 'audit_events_no_truncate', 'sale_amounts_append_only', 'sale_amounts_no_truncate',
  'inventory_cost_entries_append_only', 'inventory_cost_entries_no_truncate', 'exchange_rates_append_only', 'products_price_since']) t
 WHERE NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = t AND NOT tgisinternal AND tgenabled <> 'D');

-- rights of the two application roles
SELECT 'rights_wrong|' || count(*) FILTER (WHERE NOT ok) FROM (VALUES
  (NOT has_table_privilege('stockai_web', 'inventory_movements', 'UPDATE')), (NOT has_table_privilege('stockai_web', 'inventory_movements', 'DELETE')),
  (NOT has_table_privilege('stockai_web', 'audit_events', 'UPDATE')), (NOT has_table_privilege('stockai_web', 'sale_amounts', 'UPDATE')),
  (NOT has_table_privilege('stockai_web', 'inventory_cost_entries', 'UPDATE')), (NOT has_table_privilege('stockai_web', 'exchange_rates', 'UPDATE')),
  (NOT has_table_privilege('stockai_web', '_prisma_migrations', 'SELECT')),
  (has_table_privilege('stockai_web', 'sale_amounts', 'INSERT')), (has_table_privilege('stockai_web', 'inventory_costs', 'UPDATE')),
  (NOT has_table_privilege('stockai_worker', 'users', 'SELECT')), (NOT has_table_privilege('stockai_worker', 'sessions', 'SELECT')),
  (NOT has_table_privilege('stockai_worker', 'sale_amounts', 'SELECT')), (NOT has_table_privilege('stockai_worker', 'inventory_movements', 'INSERT')),
  (NOT has_schema_privilege('stockai_web', 'public', 'CREATE')), (NOT has_schema_privilege('stockai_worker', 'public', 'CREATE'))) v(ok);

-- worker and queue
SELECT 'worker_version|' || coalesce((SELECT version FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1), 'unknown');
SELECT 'worker_age_seconds|' || coalesce((SELECT extract(epoch FROM clock_timestamp() - max(last_seen_at))::int::text FROM worker_heartbeats), 'none');
SELECT 'worker_jobs|' || coalesce((SELECT jobs || ', ' || jobs_done || ' done, ' || jobs_failed || ' failed since ' || to_char(started_at, 'YYYY-MM-DD HH24:MI') || ' UTC' FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1), 'none');
SELECT 'queue_failed|' || count(*) FROM outbox_jobs WHERE status = 'FAILED';
SELECT 'queue_waiting_over_10_min|' || count(*) FROM outbox_jobs WHERE status IN ('PENDING', 'RUNNING') AND due_at < now() - interval '10 minutes';

-- stock: the balance must be the sum of its ledger, the cost cache the last cost entry
SELECT 'stores_vnd|' || count(*) FROM stores WHERE currency = 'VND';
SELECT 'stores_usdc|' || count(*) FROM stores WHERE currency = 'USDC';
SELECT 'movements|' || count(*) FROM inventory_movements;
SELECT 'counts|' || count(*) FROM inventory_counts;
SELECT 'balance_mismatch|' || count(*) FROM inventory_balances b
  FULL JOIN (SELECT store_id, product_id, sum(delta) AS total FROM inventory_movements GROUP BY 1, 2) m USING (store_id, product_id)
 WHERE coalesce(b.on_hand, 0) <> coalesce(m.total, 0);
SELECT 'cost_mismatch|' || count(*) FROM inventory_costs c LEFT JOIN inventory_cost_entries e ON e.product_id = c.product_id AND e.seq = c.seq
 WHERE e.id IS NULL OR e.qty_after <> c.qty OR e.value_after IS DISTINCT FROM c.value_minor;

-- The defect "a movement from before a count was corrected after it": m recorded, then count k, then correction r of m.
-- k had already made up for m, so r moved the stock away from the truth by r.delta until the next count.
WITH hit AS (
  SELECT r.id, r.product_id, r.delta, r.created_at,
         EXISTS (SELECT 1 FROM inventory_counts n WHERE n.product_id = r.product_id AND n.store_id = r.store_id AND n.created_at > r.created_at
                    AND NOT EXISTS (SELECT 1 FROM inventory_movements x WHERE x.corrects_id = n.movement_id)) AS counted_again
    FROM inventory_movements r JOIN inventory_movements m ON m.id = r.corrects_id
   WHERE r.type = 'CORRECTION' AND EXISTS (
     SELECT 1 FROM inventory_counts k WHERE k.product_id = m.product_id AND k.store_id = m.store_id
        AND k.created_at >= m.created_at AND k.created_at < r.created_at AND k.movement_id IS DISTINCT FROM m.id
        AND NOT EXISTS (SELECT 1 FROM inventory_movements x WHERE x.corrects_id = k.movement_id AND x.created_at < r.created_at)))
SELECT 'corrections|' || (SELECT count(*) FROM inventory_movements WHERE type = 'CORRECTION')
UNION ALL SELECT 'bug_corrections|' || (SELECT count(*) FROM hit)
UNION ALL SELECT 'bug_counted_again|' || (SELECT count(*) FROM hit WHERE counted_again)
UNION ALL SELECT 'bug_products_open|' || (SELECT count(DISTINCT product_id) FROM hit WHERE NOT counted_again)
UNION ALL SELECT 'bug_product|' || product_id || ' ' || to_char(-sum(delta), 'FMS999999990') FROM hit WHERE NOT counted_again GROUP BY product_id;
SELECT 'end|1';
ROLLBACK;
