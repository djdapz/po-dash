-- ============================================================================
-- V6__daily_schedule_and_sleep.sql
-- Adds configurable daily schedule targets on children and a soft-deletable
-- sleep_logs table for naps, night sleep, and morning day_wake markers.
-- ============================================================================

ALTER TABLE children
  ADD COLUMN schedule_wake_min             SMALLINT NOT NULL DEFAULT 480
    CHECK (schedule_wake_min BETWEEN 240 AND 720),
  ADD COLUMN schedule_last_feed_min        SMALLINT NOT NULL DEFAULT 1170
    CHECK (schedule_last_feed_min BETWEEN 960 AND 1380),
  ADD COLUMN schedule_asleep_min           SMALLINT NOT NULL DEFAULT 1200
    CHECK (schedule_asleep_min BETWEEN 1020 AND 1435),
  ADD COLUMN schedule_night_feed_1_min     SMALLINT NOT NULL DEFAULT 0
    CHECK (schedule_night_feed_1_min BETWEEN 0 AND 1439),
  ADD COLUMN schedule_night_feed_2_min     SMALLINT NOT NULL DEFAULT 240
    CHECK (schedule_night_feed_2_min BETWEEN 0 AND 1439),
  ADD COLUMN schedule_base_wake_window_min SMALLINT NOT NULL DEFAULT 90
    CHECK (schedule_base_wake_window_min BETWEEN 45 AND 240),
  ADD COLUMN schedule_wake_curve           TEXT NOT NULL DEFAULT 'progressive'
    CHECK (schedule_wake_curve IN ('progressive', 'flat')),
  ADD COLUMN schedule_max_nap_min          SMALLINT NOT NULL DEFAULT 120
    CHECK (schedule_max_nap_min BETWEEN 45 AND 240),
  ADD COLUMN schedule_max_feed_gap_min     SMALLINT NOT NULL DEFAULT 180
    CHECK (schedule_max_feed_gap_min BETWEEN 120 AND 270),
  ADD COLUMN schedule_bedtime_flex_min     SMALLINT NOT NULL DEFAULT 30
    CHECK (schedule_bedtime_flex_min BETWEEN 0 AND 90);

CREATE TABLE sleep_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('nap', 'night', 'day_wake')),
  cycle_date  DATE NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL,
  ended_at    TIMESTAMPTZ,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at  TIMESTAMPTZ,
  CONSTRAINT sleep_logs_end_after_start CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX idx_sleep_logs_child_cycle
  ON sleep_logs (child_id, cycle_date DESC, started_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_sleep_logs_child_started
  ON sleep_logs (child_id, started_at DESC)
  WHERE deleted_at IS NULL;

CREATE TRIGGER trg_sleep_logs_updated_at
  BEFORE UPDATE ON sleep_logs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
