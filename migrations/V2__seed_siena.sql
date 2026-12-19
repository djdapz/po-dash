-- ============================================================================
-- V2__seed_siena.sql
-- Idempotent seed data for Siena's profile, bottle tares, and baseline weight.
-- ============================================================================

INSERT INTO children (
  slug,
  name,
  dob,
  timezone,
  day_start_hour,
  nicu_daily_goal_ml,
  overnight_feeds_planned,
  default_bottle_ml,
  default_leftover_action
)
VALUES (
  'siena',
  'Siena',
  '2026-10-01',
  'America/Chicago',
  7,
  800,
  2,
  100,
  'discarded'
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO bottle_tares (child_id, label, tare_grams, sort_order)
SELECT c.id, v.label, v.tare_grams, v.sort_order
FROM children c
CROSS JOIN (
  VALUES
    ('Glass', 160.00::NUMERIC(6,2), 1::SMALLINT),
    ('Plastic', 54.54::NUMERIC(6,2), 2::SMALLINT)
) AS v(label, tare_grams, sort_order)
WHERE c.slug = 'siena'
ON CONFLICT (child_id, label) DO NOTHING;

INSERT INTO weight_logs (child_id, measured_at, weight_grams, source, note)
SELECT
  c.id,
  '2026-12-19T12:00:00Z'::TIMESTAMPTZ,
  4624,
  'home_scale',
  'Initial baseline weight migrated from dashboard default'
FROM children c
WHERE c.slug = 'siena'
  AND NOT EXISTS (
    SELECT 1 FROM weight_logs wl WHERE wl.child_id = c.id
  );
