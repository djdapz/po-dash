import {
  computeCycleDate,
  type ChildProfile,
  type CreateSleepInput,
  type SleepKind,
  type SleepLog,
  type UpdateSleepInput,
} from '@po/shared';
import { withTransaction, type DbPool } from '../db.js';
import { HttpError, toIso, toIsoOrNull, type SleepRepository } from './types.js';

function mapSleepRow(row: Record<string, unknown>): SleepLog {
  return {
    id: String(row.id),
    childId: String(row.child_id),
    kind: String(row.kind) as SleepKind,
    cycleDate: String(row.cycle_date),
    startedAt: toIso(row.started_at),
    endedAt: toIsoOrNull(row.ended_at),
    note: row.note === null ? null : String(row.note),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    deletedAt: toIsoOrNull(row.deleted_at),
  };
}

export function createPgSleepRepository(pool: DbPool): SleepRepository {
  return {
    async listSleepLogs(childId: string, limitDays = 14) {
      const safeDays = Math.max(1, Math.min(90, Math.floor(limitDays)));
      const res = await pool.query(
        `SELECT * FROM sleep_logs
         WHERE child_id = $1
           AND deleted_at IS NULL
           AND started_at >= NOW() - ($2::int * INTERVAL '1 day')
         ORDER BY started_at ASC, created_at ASC`,
        [childId, safeDays]
      );
      return res.rows.map(mapSleepRow);
    },

    async getSleepLogById(childId: string, sleepId: string) {
      const res = await pool.query(
        `SELECT * FROM sleep_logs
         WHERE child_id = $1 AND id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [childId, sleepId]
      );
      return res.rows[0] ? mapSleepRow(res.rows[0]) : null;
    },

    async createSleepLog(child: ChildProfile, input: CreateSleepInput) {
      const startedAtIso = new Date(input.startedAt).toISOString();
      const effectiveEndedAt =
        input.kind === 'day_wake'
          ? startedAtIso
          : input.endedAt
            ? new Date(input.endedAt).toISOString()
            : null;
      const cycleDate = computeCycleDate(new Date(startedAtIso), child.timezone, child.dayStartHour);

      return withTransaction(pool, async (client) => {
        if (input.id) {
          const existing = await client.query(
            'SELECT * FROM sleep_logs WHERE child_id = $1 AND id = $2 LIMIT 1',
            [child.id, input.id]
          );
          if (existing.rows[0]) {
            return mapSleepRow(existing.rows[0]);
          }
        }

        // Auto-close any open nap/night sleep when starting a new open timer or marking day_wake;
        // also deduplicate day_wake per cycle_date so there is never more than one active morning start
        if (input.kind === 'day_wake') {
          await client.query(
            `UPDATE sleep_logs
             SET deleted_at = NOW()
             WHERE child_id = $1
               AND deleted_at IS NULL
               AND kind = 'day_wake'
               AND cycle_date = $2`,
            [child.id, cycleDate]
          );
          await client.query(
            `UPDATE sleep_logs
             SET ended_at = CASE
               WHEN kind = 'nap' AND ($2::timestamptz - started_at) > INTERVAL '3 hours'
                 THEN started_at + INTERVAL '90 minutes'
               ELSE $2::timestamptz
             END
             WHERE child_id = $1
               AND deleted_at IS NULL
               AND kind IN ('night', 'nap')
               AND ended_at IS NULL
               AND started_at <= $2`,
            [child.id, startedAtIso]
          );
        } else if (effectiveEndedAt === null) {
          await client.query(
            `UPDATE sleep_logs
             SET ended_at = CASE
               WHEN kind = 'nap' AND ($2::timestamptz - started_at) > INTERVAL '3 hours'
                 THEN started_at + INTERVAL '90 minutes'
               ELSE $2::timestamptz
             END
             WHERE child_id = $1
               AND deleted_at IS NULL
               AND kind IN ('nap', 'night')
               AND ended_at IS NULL
               AND started_at <= $2`,
            [child.id, startedAtIso]
          );
        }

        const params = [
          child.id,
          input.kind,
          cycleDate,
          startedAtIso,
          effectiveEndedAt,
          input.note ?? null,
        ];
        const res = input.id
          ? await client.query(
              `INSERT INTO sleep_logs (id, child_id, kind, cycle_date, started_at, ended_at, note)
               VALUES ($7, $1, $2, $3, $4, $5, $6)
               ON CONFLICT (id) DO NOTHING
               RETURNING *`,
              [...params, input.id]
            )
          : await client.query(
              `INSERT INTO sleep_logs (child_id, kind, cycle_date, started_at, ended_at, note)
               VALUES ($1, $2, $3, $4, $5, $6)
               RETURNING *`,
              params
            );

        if (res.rows[0]) return mapSleepRow(res.rows[0]);
        if (input.id) {
          const dup = await client.query(
            'SELECT * FROM sleep_logs WHERE child_id = $1 AND id = $2 LIMIT 1',
            [child.id, input.id]
          );
          if (dup.rows[0]) return mapSleepRow(dup.rows[0]);
        }
        throw new HttpError(409, 'Sleep log ID conflict');
      });
    },

    async updateSleepLog(child: ChildProfile, sleepId: string, input: UpdateSleepInput) {
      const existingRes = await pool.query(
        `SELECT * FROM sleep_logs
         WHERE child_id = $1 AND id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [child.id, sleepId]
      );
      if (!existingRes.rows[0]) return null;
      const existing = mapSleepRow(existingRes.rows[0]);

      const nextKind = input.kind ?? existing.kind;
      const nextStartedAt = input.startedAt
        ? new Date(input.startedAt).toISOString()
        : existing.startedAt;
      const nextEndedAt =
        nextKind === 'day_wake'
          ? nextStartedAt
          : input.endedAt !== undefined
            ? input.endedAt
              ? new Date(input.endedAt).toISOString()
              : null
            : existing.endedAt;

      if (nextEndedAt && Date.parse(nextEndedAt) < Date.parse(nextStartedAt)) {
        throw new HttpError(400, 'endedAt must be greater than or equal to startedAt');
      }

      const nextCycleDate = computeCycleDate(
        new Date(nextStartedAt),
        child.timezone,
        child.dayStartHour
      );
      const nextNote = input.note !== undefined ? input.note : existing.note;

      const res = await pool.query(
        `UPDATE sleep_logs
         SET kind = $3, cycle_date = $4, started_at = $5, ended_at = $6, note = $7
         WHERE child_id = $1 AND id = $2 AND deleted_at IS NULL
         RETURNING *`,
        [child.id, sleepId, nextKind, nextCycleDate, nextStartedAt, nextEndedAt, nextNote]
      );
      return res.rows[0] ? mapSleepRow(res.rows[0]) : null;
    },

    async softDeleteSleepLog(childId: string, sleepId: string) {
      const res = await pool.query(
        `UPDATE sleep_logs
         SET deleted_at = COALESCE(deleted_at, NOW())
         WHERE child_id = $1 AND id = $2
         RETURNING *`,
        [childId, sleepId]
      );
      return res.rows[0] ? mapSleepRow(res.rows[0]) : null;
    },

    async restoreSleepLog(childId: string, sleepId: string) {
      const res = await pool.query(
        `UPDATE sleep_logs
         SET deleted_at = NULL
         WHERE child_id = $1 AND id = $2
         RETURNING *`,
        [childId, sleepId]
      );
      return res.rows[0] ? mapSleepRow(res.rows[0]) : null;
    },
  };
}
