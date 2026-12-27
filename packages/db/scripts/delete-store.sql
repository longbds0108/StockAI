-- Deletes ONE store and everything that belongs to it, or shows what would be deleted. Run through delete-store.sh only.
-- Variables: store = its id, apply = 1 to delete. One transaction: everything or nothing.
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT set_config('stockai.delete_store', :'store', true) \g /dev/null
CREATE TEMP TABLE removed (table_name text PRIMARY KEY, n bigint NOT NULL) ON COMMIT DROP;
DO $$
DECLARE
  sid uuid := current_setting('stockai.delete_store')::uuid;
  t text; k bigint; todo text[]; later text[]; guarded text[];
BEGIN
  PERFORM 1 FROM stores WHERE id = sid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such store'; END IF;
  SELECT array_agg(table_name::text ORDER BY table_name) INTO todo
    FROM information_schema.columns c JOIN information_schema.tables USING (table_schema, table_name)
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND c.column_name = 'store_id';
  -- history is append-only by trigger. Those triggers rest for this transaction, in the tables that have them, and nowhere else.
  SELECT coalesce(array_agg(DISTINCT c.relname::text), '{}') INTO guarded
    FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE NOT g.tgisinternal AND c.relname = ANY (todo) AND c.relnamespace = 'public'::regnamespace;
  FOREACH t IN ARRAY guarded LOOP EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t); END LOOP;
  -- children before parents, without a list that a later migration could make wrong: what is still referred to waits for the next round
  WHILE cardinality(todo) > 0 LOOP
    later := '{}';
    FOREACH t IN ARRAY todo LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE store_id = $1', t) USING sid;
        GET DIAGNOSTICS k = ROW_COUNT;
        IF k > 0 THEN INSERT INTO removed VALUES (t, k); END IF;
      EXCEPTION WHEN foreign_key_violation THEN later := later || t;
      END;
    END LOOP;
    IF cardinality(later) = cardinality(todo) THEN RAISE EXCEPTION 'these tables refer to each other: %', later; END IF;
    todo := later;
  END LOOP;
  DELETE FROM stores WHERE id = sid;
  INSERT INTO removed VALUES ('stores', 1);
  FOREACH t IN ARRAY guarded LOOP EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t); END LOOP;
END $$;
SELECT table_name || ' ' || n FROM removed ORDER BY table_name;
\if :apply
COMMIT;
\else
ROLLBACK;
\endif
