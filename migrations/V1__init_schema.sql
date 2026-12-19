-- ============================================================================
-- V1__init_schema.sql
-- Standard PostgreSQL 14+ schema for Siena PO Feeding Dashboard.
-- Uses built-in gen_random_uuid() (no Cloud-SQL-only extensions required).
-- ============================================================================

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 1. Child profile + synced clinical & logging defaults
-- ----------------------------------------------------------------------------
CREATE TABLE children (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                        TEXT NOT NULL UNIQUE,
  name                        TEXT NOT NULL,
  dob                         DATE NOT NULL,
  timezone                    TEXT NOT NULL DEFAULT 'America/Chicago',
  day_start_hour              SMALLINT NOT NULL DEFAULT 7
                              CHECK (day_start_hour BETWEEN 0 AND 23),

  -- Clinical targets & plan
  nicu_daily_goal_ml          NUMERIC(6,2) NOT NULL DEFAULT 800
                              CHECK (nicu_daily_goal_ml > 0),
  overnight_feeds_planned     SMALLINT NOT NULL DEFAULT 2
                              CHECK (overnight_feeds_planned IN (0, 1, 2)),

  -- Logging defaults (replaces sheet carry-forward + po-log-defaults)
  default_bottle_ml           NUMERIC(6,2) NOT NULL DEFAULT 100
                              CHECK (default_bottle_ml >= 0),
  default_leftover_action     TEXT NOT NULL DEFAULT 'discarded'
                              CHECK (default_leftover_action IN ('tubed', 'discarded')),
  default_fortification_kcal  SMALLINT
                              CHECK (default_fortification_kcal IS NULL
                                     OR default_fortification_kcal BETWEEN 15 AND 35),
  default_bottle_type         TEXT,
  default_nipple_type         TEXT,

  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. Feeds (core event log — canonical mL, explicit attributes & carry-overs)
-- ----------------------------------------------------------------------------
CREATE TABLE feeds (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,

  -- Timing & 7:00 AM feeding cycle alignment
  started_at                  TIMESTAMPTZ NOT NULL,
  started_at_inferred         BOOLEAN NOT NULL DEFAULT FALSE,
  cycle_date                  DATE NOT NULL,
  legacy_slot_code            SMALLINT
                              CHECK (legacy_slot_code IS NULL
                                     OR legacy_slot_code BETWEEN 1 AND 8),

  -- Volumes (always stored canonically in mL; NUMERIC avoids float drift)
  bottle_ml                   NUMERIC(6,2) NOT NULL CHECK (bottle_ml >= 0),
  not_finished_ml             NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (not_finished_ml >= 0),
  leftover_action             TEXT
                              CHECK (leftover_action IS NULL
                                     OR leftover_action IN ('tubed', 'discarded', 'carry_over')),
  emesis_ml                   NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (emesis_ml >= 0),

  -- Explicit carry-over linking
  parent_feed_id              UUID REFERENCES feeds(id) ON DELETE SET NULL,
  used_carryover              BOOLEAN,
  carryover_used_ml           NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (carryover_used_ml >= 0),
  carryover_expired_override  BOOLEAN NOT NULL DEFAULT FALSE,

  -- Materialized per-feed clinical attributes (no read-time carry-forward)
  fortification_kcal          SMALLINT
                              CHECK (fortification_kcal IS NULL
                                     OR fortification_kcal BETWEEN 15 AND 35),
  bottle_type                 TEXT,
  nipple_type                 TEXT,
  additions                   TEXT[] NOT NULL DEFAULT '{}',
  note                        TEXT,

  -- Audit, soft-delete (1-tap Undo), idempotent import & future auth hooks
  logged_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at                  TIMESTAMPTZ,
  legacy_sheet_row            INT,
  created_by                  TEXT,
  updated_by                  TEXT,

  CONSTRAINT feeds_no_self_parent CHECK (parent_feed_id IS NULL OR parent_feed_id <> id),
  CONSTRAINT feeds_carryover_le_bottle CHECK (carryover_used_ml <= bottle_ml)
);

CREATE INDEX idx_feeds_child_cycle
  ON feeds (child_id, cycle_date DESC, started_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_feeds_child_started
  ON feeds (child_id, started_at DESC, logged_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_feeds_parent
  ON feeds (parent_feed_id)
  WHERE parent_feed_id IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX idx_feeds_legacy_row
  ON feeds (child_id, legacy_sheet_row)
  WHERE legacy_sheet_row IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Weight history (replaces single localStorage po-weight-g)
-- ----------------------------------------------------------------------------
CREATE TABLE weight_logs (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  measured_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  weight_grams                INT NOT NULL CHECK (weight_grams BETWEEN 500 AND 30000),
  source                      TEXT,
  note                        TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at                  TIMESTAMPTZ,
  created_by                  TEXT
);

CREATE INDEX idx_weight_logs_child_measured
  ON weight_logs (child_id, measured_at DESC)
  WHERE deleted_at IS NULL;

-- ----------------------------------------------------------------------------
-- 4. Bottle tare weights for optional scale leftover calculator
-- ----------------------------------------------------------------------------
CREATE TABLE bottle_tares (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  label                       TEXT NOT NULL,
  tare_grams                  NUMERIC(6,2) NOT NULL CHECK (tare_grams > 0),
  sort_order                  SMALLINT NOT NULL DEFAULT 0,
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (child_id, label)
);

-- ----------------------------------------------------------------------------
-- 5. Dismissed quiet log-check warnings
-- ----------------------------------------------------------------------------
CREATE TABLE dismissed_warnings (
  child_id                    UUID NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  warning_key                 TEXT NOT NULL,
  dismissed_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (child_id, warning_key)
);

-- ----------------------------------------------------------------------------
-- Automatic updated_at triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_children_updated_at
  BEFORE UPDATE ON children
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_feeds_updated_at
  BEFORE UPDATE ON feeds
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_bottle_tares_updated_at
  BEFORE UPDATE ON bottle_tares
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
