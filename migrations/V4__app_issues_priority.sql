-- ============================================================================
-- V4__app_issues_priority.sql
-- Adds explicit top-down priority ordering (sort_order) to app_issues for
-- drag-and-drop backlog prioritization.
-- ============================================================================

ALTER TABLE app_issues
  ADD COLUMN sort_order INT NOT NULL DEFAULT 0;

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END ASC, created_at DESC, id DESC
    ) * 10 AS next_order
  FROM app_issues
)
UPDATE app_issues
SET sort_order = ranked.next_order
FROM ranked
WHERE app_issues.id = ranked.id;

DROP INDEX IF EXISTS idx_app_issues_status_created;

CREATE INDEX idx_app_issues_status_order
  ON app_issues (status, sort_order ASC, created_at DESC)
  WHERE deleted_at IS NULL;
