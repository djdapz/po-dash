-- ============================================================================
-- V7__app_issues_priority_bucket.sql
-- Adds P0 / P1 / P2 priority buckets to app_issues (defaulting to P2) and
-- indexes active/archived listings by priority tier before sort_order.
-- ============================================================================

ALTER TABLE app_issues
  ADD COLUMN priority TEXT NOT NULL DEFAULT 'P2'
    CHECK (priority IN ('P0', 'P1', 'P2'));

DROP INDEX IF EXISTS idx_app_issues_status_order;

CREATE INDEX idx_app_issues_status_priority_order
  ON app_issues (status, priority ASC, sort_order ASC, created_at ASC)
  WHERE deleted_at IS NULL;
