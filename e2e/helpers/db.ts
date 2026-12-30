import pg from 'pg';

export const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://siena_po_app:localdev@127.0.0.1:5432/siena_po';

export async function resetDb() {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query('SELECT id FROM children WHERE slug = $1 LIMIT 1', ['siena']);
    if (!res.rows[0]) {
      throw new Error('Seeded child "siena" missing. Run Flyway migrations before E2E tests.');
    }
    const childId = String(res.rows[0].id);

    await client.query('DELETE FROM feeds WHERE child_id = $1', [childId]);
    await client.query('DELETE FROM sleep_logs WHERE child_id = $1', [childId]);
    await client.query('DELETE FROM app_issues');
    await client.query('DELETE FROM dismissed_warnings WHERE child_id = $1', [childId]);
    await client.query('DELETE FROM weight_logs WHERE child_id = $1', [childId]);
    await client.query(
      `INSERT INTO weight_logs (child_id, measured_at, weight_grams, source, note)
       VALUES ($1, '2026-12-19T12:00:00Z'::TIMESTAMPTZ, 4624, 'home_scale', 'E2E baseline')`,
      [childId]
    );
    await client.query('DELETE FROM bottle_tares WHERE child_id = $1', [childId]);
    await client.query(
      `INSERT INTO bottle_tares (child_id, label, tare_grams, sort_order)
       VALUES ($1, 'Glass', 160.00, 1), ($1, 'Plastic', 54.54, 2)`,
      [childId]
    );
    await client.query(
      `UPDATE children
       SET nicu_daily_goal_ml = 800,
           overnight_feeds_planned = 2,
           default_bottle_ml = 100,
           default_leftover_action = 'discarded',
           default_fortification_kcal = 20,
           default_bottle_type = 'Wide',
           default_nipple_type = 'P',
           schedule_wake_min = 480,
           schedule_last_feed_min = 1170,
           schedule_asleep_min = 1200,
           schedule_night_feed_1_min = 0,
           schedule_night_feed_2_min = 240,
           schedule_base_wake_window_min = 90,
           schedule_wake_curve = 'progressive',
           schedule_max_nap_min = 120,
           schedule_max_feed_gap_min = 180,
           schedule_bedtime_flex_min = 30
       WHERE id = $1`,
      [childId]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

export function dayKeyChicago(daysAgo: number): string {
  const dt = new Date(Date.now() - daysAgo * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}
