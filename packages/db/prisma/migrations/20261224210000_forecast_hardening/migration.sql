-- M2 hardening (additive).
-- SETTINGS_CHANGE: a run requested because product settings that affect the forecast were changed.
ALTER TYPE "ForecastTrigger" ADD VALUE 'SETTINGS_CHANGE';

-- inputs_at: when the run started reading its inputs. Used to order runs and to detect data changed
-- after a run. Nullable only for runs that finished before this migration.
ALTER TABLE "forecast_runs" ADD COLUMN "inputs_at" TIMESTAMPTZ(6);
