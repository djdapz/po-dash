-- ============================================================================
-- V8__app_issues_screenshot.sql
-- Stores optional compressed screenshot data URLs directly on app_issues so
-- visual bugs can be captured in 1 tap from mobile without external buckets.
-- ============================================================================

ALTER TABLE app_issues
  ADD COLUMN IF NOT EXISTS screenshot_data_url TEXT;
