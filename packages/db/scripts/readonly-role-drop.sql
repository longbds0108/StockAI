-- Removes the temporary role of readonly-role.sql. Run by the same owner. Changes no data.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockai_readonly') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM stockai_readonly; -- column rights go with the table rights
    REVOKE ALL ON SCHEMA public FROM stockai_readonly;
    DROP ROLE stockai_readonly;
  END IF;
END $$;
