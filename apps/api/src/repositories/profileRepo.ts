import type {
  BottleTare,
  ChildProfile,
  CreateWeightInput,
  ReplaceBottleTaresInput,
  StickyLeftoverAction,
  UpdateSettingsInput,
  UpdateWeightInput,
  WeightLog,
} from '@po/shared';
import { withTransaction, type DbPool } from '../db.js';
import { HttpError, toIso, toIsoOrNull, type ProfileRepository } from './types.js';

function mapChildRow(row: Record<string, unknown>): ChildProfile {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    dob: String(row.dob),
    timezone: String(row.timezone),
    dayStartHour: Number(row.day_start_hour),
    nicuDailyGoalMl: Number(row.nicu_daily_goal_ml),
    overnightFeedsPlanned: Number(row.overnight_feeds_planned) as 0 | 1 | 2,
    defaultBottleMl: Number(row.default_bottle_ml),
    defaultLeftoverAction: String(row.default_leftover_action) as StickyLeftoverAction,
    defaultFortificationKcal:
      row.default_fortification_kcal === null || row.default_fortification_kcal === undefined
        ? null
        : Number(row.default_fortification_kcal),
    defaultBottleType: row.default_bottle_type === null ? null : String(row.default_bottle_type),
    defaultNippleType: row.default_nipple_type === null ? null : String(row.default_nipple_type),
    scheduleWakeMin:
      row.schedule_wake_min === undefined ? undefined : Number(row.schedule_wake_min),
    scheduleLastFeedMin:
      row.schedule_last_feed_min === undefined ? undefined : Number(row.schedule_last_feed_min),
    scheduleAsleepMin:
      row.schedule_asleep_min === undefined ? undefined : Number(row.schedule_asleep_min),
    scheduleNightFeed1Min:
      row.schedule_night_feed_1_min === undefined
        ? undefined
        : Number(row.schedule_night_feed_1_min),
    scheduleNightFeed2Min:
      row.schedule_night_feed_2_min === undefined
        ? undefined
        : Number(row.schedule_night_feed_2_min),
    scheduleBaseWakeWindowMin:
      row.schedule_base_wake_window_min === undefined
        ? undefined
        : Number(row.schedule_base_wake_window_min),
    scheduleWakeCurve:
      row.schedule_wake_curve === undefined
        ? undefined
        : (String(row.schedule_wake_curve) as 'progressive' | 'flat'),
    scheduleMaxNapMin:
      row.schedule_max_nap_min === undefined ? undefined : Number(row.schedule_max_nap_min),
    scheduleMaxFeedGapMin:
      row.schedule_max_feed_gap_min === undefined
        ? undefined
        : Number(row.schedule_max_feed_gap_min),
    scheduleBedtimeFlexMin:
      row.schedule_bedtime_flex_min === undefined
        ? undefined
        : Number(row.schedule_bedtime_flex_min),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapWeightRow(row: Record<string, unknown>): WeightLog {
  return {
    id: String(row.id),
    childId: String(row.child_id),
    measuredAt: toIso(row.measured_at),
    weightGrams: Number(row.weight_grams),
    source: row.source === null ? null : String(row.source),
    note: row.note === null ? null : String(row.note),
    createdAt: toIso(row.created_at),
    deletedAt: toIsoOrNull(row.deleted_at),
    createdBy: row.created_by === null ? null : String(row.created_by),
  };
}

function mapTareRow(row: Record<string, unknown>): BottleTare {
  return {
    id: String(row.id),
    childId: String(row.child_id),
    label: String(row.label),
    tareGrams: Number(row.tare_grams),
    sortOrder: Number(row.sort_order),
    updatedAt: toIso(row.updated_at),
  };
}

export function createPgProfileRepository(pool: DbPool): ProfileRepository {
  return {
    async getChildBySlug(slug: string) {
      const res = await pool.query('SELECT * FROM children WHERE slug = $1 LIMIT 1', [slug]);
      return res.rows[0] ? mapChildRow(res.rows[0]) : null;
    },

    async listWeights(childId: string) {
      const res = await pool.query(
        `SELECT * FROM weight_logs
         WHERE child_id = $1 AND deleted_at IS NULL
         ORDER BY measured_at DESC, created_at DESC`,
        [childId]
      );
      return res.rows.map(mapWeightRow);
    },

    async createWeight(childId: string, input: CreateWeightInput) {
      const measuredAt = input.measuredAt
        ? new Date(input.measuredAt).toISOString()
        : new Date().toISOString();
      if (input.id) {
        const res = await pool.query(
          `INSERT INTO weight_logs (id, child_id, measured_at, weight_grams, source, note)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING
           RETURNING *`,
          [input.id, childId, measuredAt, input.weightGrams, input.source ?? null, input.note ?? null]
        );
        if (res.rows[0]) return mapWeightRow(res.rows[0]);
        const existing = await pool.query(
          'SELECT * FROM weight_logs WHERE child_id = $1 AND id = $2 LIMIT 1',
          [childId, input.id]
        );
        if (!existing.rows[0]) throw new HttpError(409, 'Weight ID conflict');
        return mapWeightRow(existing.rows[0]);
      }

      const res = await pool.query(
        `INSERT INTO weight_logs (child_id, measured_at, weight_grams, source, note)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [childId, measuredAt, input.weightGrams, input.source ?? null, input.note ?? null]
      );
      return mapWeightRow(res.rows[0]);
    },

    async updateWeight(childId: string, weightId: string, input: UpdateWeightInput) {
      const sets: string[] = [];
      const params: unknown[] = [];
      const add = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (input.measuredAt !== undefined) add('measured_at', new Date(input.measuredAt).toISOString());
      if (input.weightGrams !== undefined) add('weight_grams', input.weightGrams);
      if (input.source !== undefined) add('source', input.source);
      if (input.note !== undefined) add('note', input.note);

      if (sets.length === 0) {
        const res = await pool.query(
          `SELECT * FROM weight_logs
           WHERE child_id = $1 AND id = $2 AND deleted_at IS NULL
           LIMIT 1`,
          [childId, weightId]
        );
        return res.rows[0] ? mapWeightRow(res.rows[0]) : null;
      }

      params.push(childId, weightId);
      const res = await pool.query(
        `UPDATE weight_logs
         SET ${sets.join(', ')}
         WHERE child_id = $${params.length - 1} AND id = $${params.length} AND deleted_at IS NULL
         RETURNING *`,
        params
      );
      return res.rows[0] ? mapWeightRow(res.rows[0]) : null;
    },

    async softDeleteWeight(childId: string, weightId: string) {
      const res = await pool.query(
        `UPDATE weight_logs
         SET deleted_at = COALESCE(deleted_at, NOW())
         WHERE child_id = $1 AND id = $2
         RETURNING *`,
        [childId, weightId]
      );
      return res.rows[0] ? mapWeightRow(res.rows[0]) : null;
    },

    async updateSettings(childId: string, input: UpdateSettingsInput) {
      const sets: string[] = [];
      const params: unknown[] = [];
      const add = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (input.nicuDailyGoalMl !== undefined) add('nicu_daily_goal_ml', input.nicuDailyGoalMl);
      if (input.overnightFeedsPlanned !== undefined) {
        add('overnight_feeds_planned', input.overnightFeedsPlanned);
      }
      if (input.defaultBottleMl !== undefined) add('default_bottle_ml', input.defaultBottleMl);
      if (input.defaultLeftoverAction !== undefined) {
        add('default_leftover_action', input.defaultLeftoverAction);
      }
      if (input.defaultFortificationKcal !== undefined) {
        add('default_fortification_kcal', input.defaultFortificationKcal);
      }
      if (input.defaultBottleType !== undefined) add('default_bottle_type', input.defaultBottleType);
      if (input.defaultNippleType !== undefined) add('default_nipple_type', input.defaultNippleType);
      if (input.scheduleWakeMin !== undefined) add('schedule_wake_min', input.scheduleWakeMin);
      if (input.scheduleLastFeedMin !== undefined) {
        add('schedule_last_feed_min', input.scheduleLastFeedMin);
      }
      if (input.scheduleAsleepMin !== undefined) add('schedule_asleep_min', input.scheduleAsleepMin);
      if (input.scheduleNightFeed1Min !== undefined) {
        add('schedule_night_feed_1_min', input.scheduleNightFeed1Min);
      }
      if (input.scheduleNightFeed2Min !== undefined) {
        add('schedule_night_feed_2_min', input.scheduleNightFeed2Min);
      }
      if (input.scheduleBaseWakeWindowMin !== undefined) {
        add('schedule_base_wake_window_min', input.scheduleBaseWakeWindowMin);
      }
      if (input.scheduleWakeCurve !== undefined) {
        add('schedule_wake_curve', input.scheduleWakeCurve);
      }
      if (input.scheduleMaxNapMin !== undefined) add('schedule_max_nap_min', input.scheduleMaxNapMin);
      if (input.scheduleMaxFeedGapMin !== undefined) {
        add('schedule_max_feed_gap_min', input.scheduleMaxFeedGapMin);
      }
      if (input.scheduleBedtimeFlexMin !== undefined) {
        add('schedule_bedtime_flex_min', input.scheduleBedtimeFlexMin);
      }

      if (sets.length === 0) {
        const res = await pool.query('SELECT * FROM children WHERE id = $1 LIMIT 1', [childId]);
        return res.rows[0] ? mapChildRow(res.rows[0]) : null;
      }

      params.push(childId);
      const res = await pool.query(
        `UPDATE children SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
        params
      );
      return res.rows[0] ? mapChildRow(res.rows[0]) : null;
    },

    async listBottleTares(childId: string) {
      const res = await pool.query(
        `SELECT * FROM bottle_tares
         WHERE child_id = $1
         ORDER BY sort_order ASC, label ASC`,
        [childId]
      );
      return res.rows.map(mapTareRow);
    },

    async replaceBottleTares(childId: string, input: ReplaceBottleTaresInput) {
      return withTransaction(pool, async (client) => {
        await client.query('DELETE FROM bottle_tares WHERE child_id = $1', [childId]);
        const inserted: BottleTare[] = [];
        for (let i = 0; i < input.tares.length; i++) {
          const item = input.tares[i];
          const res = await client.query(
            `INSERT INTO bottle_tares (child_id, label, tare_grams, sort_order)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [childId, item.label, item.tareGrams, item.sortOrder ?? i + 1]
          );
          inserted.push(mapTareRow(res.rows[0]));
        }
        return inserted;
      });
    },

    async listDismissedWarnings(childId: string) {
      const res = await pool.query(
        'SELECT warning_key FROM dismissed_warnings WHERE child_id = $1 ORDER BY dismissed_at ASC',
        [childId]
      );
      return res.rows.map((r) => String(r.warning_key));
    },

    async dismissWarning(childId: string, key: string) {
      await pool.query(
        `INSERT INTO dismissed_warnings (child_id, warning_key)
         VALUES ($1, $2)
         ON CONFLICT (child_id, warning_key) DO NOTHING`,
        [childId, key]
      );
    },

    async restoreWarning(childId: string, key: string) {
      await pool.query(
        'DELETE FROM dismissed_warnings WHERE child_id = $1 AND warning_key = $2',
        [childId, key]
      );
    },

    async clearDismissedWarnings(childId: string) {
      await pool.query('DELETE FROM dismissed_warnings WHERE child_id = $1', [childId]);
    },
  };
}
