-- M2.1 (A1): a SUPERSEDED run is final, like DONE and FAILED. It records completed_at and an error code
-- (INPUTS_CHANGED) and has no result rows.

ALTER TABLE "forecast_runs" DROP CONSTRAINT "forecast_runs_done_check";
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_done_check" CHECK (
  ("status" = 'DONE' AND "completed_at" IS NOT NULL AND "error_code" IS NULL)
  OR ("status" IN ('FAILED', 'SUPERSEDED') AND "completed_at" IS NOT NULL AND "error_code" IS NOT NULL)
  OR ("status" IN ('QUEUED', 'RUNNING') AND "completed_at" IS NULL)
);

CREATE OR REPLACE FUNCTION "forecast_run_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'forecast_runs is append-only (DELETE rejected)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('DONE', 'FAILED', 'SUPERSEDED') THEN
    RAISE EXCEPTION 'forecast run % is final (%s rejected)', OLD.id, TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.id <> OLD.id OR NEW.store_id <> OLD.store_id OR NEW.trigger <> OLD.trigger
     OR NEW.as_of <> OLD.as_of OR NEW.algorithm_version <> OLD.algorithm_version OR NEW.params <> OLD.params THEN
    RAISE EXCEPTION 'forecast run identity and inputs are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
