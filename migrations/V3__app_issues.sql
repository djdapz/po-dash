-- ============================================================================
-- V3__app_issues.sql
-- Lightweight app issue / backlog tracker for capturing bugs & polish ideas
-- on the go and reviewing them on /backlog (/#/backlog).
-- ============================================================================

CREATE TABLE app_issues (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  details     TEXT,
  category    TEXT NOT NULL DEFAULT 'bug'
              CHECK (category IN ('bug', 'ui', 'idea')),
  status      TEXT NOT NULL DEFAULT 'open'
              CHECK (status IN ('open', 'done')),
  page_path   TEXT,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  deleted_at  TIMESTAMPTZ
);

CREATE INDEX idx_app_issues_status_created
  ON app_issues (status, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TRIGGER trg_app_issues_updated_at
  BEFORE UPDATE ON app_issues
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
