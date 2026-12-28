-- ============================================================================
-- V5__app_issues_workflow_states.sql
-- Expands app_issues.status from ('open', 'done') to the 4-stage lifecycle:
--   'new' -> 'in_flight' -> 'pushed' -> 'verified'
-- Existing 'open' rows migrate to 'new'; 'done' rows migrate to 'verified'.
-- ============================================================================

ALTER TABLE app_issues
  DROP CONSTRAINT IF EXISTS app_issues_status_check;

UPDATE app_issues
SET status = CASE
  WHEN status = 'open' THEN 'new'
  WHEN status = 'done' THEN 'verified'
  ELSE status
END
WHERE status IN ('open', 'done');

ALTER TABLE app_issues
  ALTER COLUMN status SET DEFAULT 'new',
  ADD CONSTRAINT app_issues_status_check
    CHECK (status IN ('new', 'in_flight', 'pushed', 'verified'));
