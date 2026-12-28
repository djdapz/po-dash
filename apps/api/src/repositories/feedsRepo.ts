import {
  computeCycleDate,
  type ChildProfile,
  type CreateFeedInput,
  type FeedRecord,
  type LeftoverAction,
  type UpdateFeedInput,
} from '@po/shared';
import { withTransaction, type DbPool } from '../db.js';
import { HttpError, toIso, toIsoOrNull, type FeedsRepository } from './types.js';

function mapFeedRow(row: Record<string, unknown>): FeedRecord {
  return {
    id: String(row.id),
    childId: String(row.child_id),
    startedAt: toIso(row.started_at),
    startedAtInferred: Boolean(row.started_at_inferred),
    cycleDate: String(row.cycle_date),
    legacySlotCode:
      row.legacy_slot_code === null || row.legacy_slot_code === undefined
        ? null
        : Number(row.legacy_slot_code),
    bottleMl: Number(row.bottle_ml),
    notFinishedMl: Number(row.not_finished_ml),
    leftoverAction:
      row.leftover_action === null || row.leftover_action === undefined
        ? null
        : (String(row.leftover_action) as LeftoverAction),
    emesisMl: Number(row.emesis_ml),
    parentFeedId: row.parent_feed_id === null ? null : String(row.parent_feed_id),
    usedCarryover:
      row.used_carryover === null || row.used_carryover === undefined
        ? null
        : Boolean(row.used_carryover),
    carryoverUsedMl: Number(row.carryover_used_ml),
    carryoverExpiredOverride: Boolean(row.carryover_expired_override),
    fortificationKcal:
      row.fortification_kcal === null || row.fortification_kcal === undefined
        ? null
        : Number(row.fortification_kcal),
    bottleType: row.bottle_type === null ? null : String(row.bottle_type),
    nippleType: row.nipple_type === null ? null : String(row.nipple_type),
    additions: Array.isArray(row.additions) ? row.additions.map(String) : [],
    note: row.note === null ? null : String(row.note),
    loggedAt: toIso(row.logged_at),
    updatedAt: toIso(row.updated_at),
    deletedAt: toIsoOrNull(row.deleted_at),
    legacySheetRow:
      row.legacy_sheet_row === null || row.legacy_sheet_row === undefined
        ? null
        : Number(row.legacy_sheet_row),
    createdBy: row.created_by === null ? null : String(row.created_by),
    updatedBy: row.updated_by === null ? null : String(row.updated_by),
  };
}

export function createPgFeedsRepository(pool: DbPool): FeedsRepository {
  return {
    async listFeeds(childId: string) {
      const res = await pool.query(
        `SELECT * FROM feeds
         WHERE child_id = $1 AND deleted_at IS NULL
         ORDER BY cycle_date ASC, started_at ASC, logged_at ASC, id ASC`,
        [childId]
      );
      return res.rows.map(mapFeedRow);
    },

    async getFeedById(childId: string, feedId: string) {
      const res = await pool.query(
        'SELECT * FROM feeds WHERE child_id = $1 AND id = $2 LIMIT 1',
        [childId, feedId]
      );
      return res.rows[0] ? mapFeedRow(res.rows[0]) : null;
    },

    async createFeed(child: ChildProfile, input: CreateFeedInput) {
      return withTransaction(pool, async (client) => {
        const startedAt = input.startedAt ? new Date(input.startedAt) : new Date();
        const cycleDate =
          input.cycleDate ?? computeCycleDate(startedAt, child.timezone, child.dayStartHour);

        const resolvedLeftoverAction =
          input.leftoverAction === undefined
            ? child.defaultLeftoverAction
            : input.leftoverAction;
        const resolvedFort =
          input.fortificationKcal === undefined
            ? child.defaultFortificationKcal
            : input.fortificationKcal;
        const resolvedBottleType =
          input.bottleType === undefined ? child.defaultBottleType : input.bottleType;
        const resolvedNippleType =
          input.nippleType === undefined ? child.defaultNippleType : input.nippleType;

        let insertedRow: Record<string, unknown> | undefined;
        if (input.id) {
          const res = await client.query(
            `INSERT INTO feeds (
               id, child_id, started_at, started_at_inferred, cycle_date, legacy_slot_code,
               bottle_ml, not_finished_ml, leftover_action, emesis_ml,
               parent_feed_id, used_carryover, carryover_used_ml, carryover_expired_override,
               fortification_kcal, bottle_type, nipple_type, additions, note
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
             ON CONFLICT (id) DO NOTHING
             RETURNING *`,
            [
              input.id,
              child.id,
              startedAt.toISOString(),
              input.startedAtInferred ?? false,
              cycleDate,
              input.legacySlotCode ?? null,
              input.bottleMl,
              input.notFinishedMl ?? 0,
              resolvedLeftoverAction,
              input.emesisMl ?? 0,
              input.parentFeedId ?? null,
              input.usedCarryover ?? null,
              input.carryoverUsedMl ?? 0,
              input.carryoverExpiredOverride ?? false,
              resolvedFort,
              resolvedBottleType,
              resolvedNippleType,
              input.additions ?? [],
              input.note ?? null,
            ]
          );
          insertedRow = res.rows[0];
          if (!insertedRow) {
            const existing = await client.query('SELECT * FROM feeds WHERE id = $1 LIMIT 1', [
              input.id,
            ]);
            if (!existing.rows[0]) {
              throw new HttpError(409, 'Feed ID conflict');
            }
            if (String(existing.rows[0].child_id) !== child.id) {
              throw new HttpError(409, 'Feed ID belongs to another child profile');
            }
            return { feed: mapFeedRow(existing.rows[0]), created: false };
          }
        } else {
          const res = await client.query(
            `INSERT INTO feeds (
               child_id, started_at, started_at_inferred, cycle_date, legacy_slot_code,
               bottle_ml, not_finished_ml, leftover_action, emesis_ml,
               parent_feed_id, used_carryover, carryover_used_ml, carryover_expired_override,
               fortification_kcal, bottle_type, nipple_type, additions, note
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
             RETURNING *`,
            [
              child.id,
              startedAt.toISOString(),
              input.startedAtInferred ?? false,
              cycleDate,
              input.legacySlotCode ?? null,
              input.bottleMl,
              input.notFinishedMl ?? 0,
              resolvedLeftoverAction,
              input.emesisMl ?? 0,
              input.parentFeedId ?? null,
              input.usedCarryover ?? null,
              input.carryoverUsedMl ?? 0,
              input.carryoverExpiredOverride ?? false,
              resolvedFort,
              resolvedBottleType,
              resolvedNippleType,
              input.additions ?? [],
              input.note ?? null,
            ]
          );
          insertedRow = res.rows[0];
        }

        if (!insertedRow) {
          throw new HttpError(500, 'Failed to insert feed');
        }

        // Update sticky logging defaults inside the same transaction
        if (input.updateDefaults !== false) {
          const sets: string[] = [];
          const params: unknown[] = [];

          if (input.usedCarryover !== true && input.bottleMl > 0) {
            params.push(input.bottleMl);
            sets.push(`default_bottle_ml = $${params.length}`);
          }
          if (input.leftoverAction === 'tubed' || input.leftoverAction === 'discarded') {
            params.push(input.leftoverAction);
            sets.push(`default_leftover_action = $${params.length}`);
          }
          if (input.fortificationKcal !== undefined) {
            params.push(input.fortificationKcal);
            sets.push(`default_fortification_kcal = $${params.length}`);
          }
          if (input.bottleType !== undefined) {
            params.push(input.bottleType);
            sets.push(`default_bottle_type = $${params.length}`);
          }
          if (input.nippleType !== undefined) {
            params.push(input.nippleType);
            sets.push(`default_nipple_type = $${params.length}`);
          }

          if (sets.length > 0) {
            params.push(child.id);
            await client.query(
              `UPDATE children SET ${sets.join(', ')} WHERE id = $${params.length}`,
              params
            );
          }
        }

        return { feed: mapFeedRow(insertedRow), created: true };
      });
    },

    async updateFeed(child: ChildProfile, feedId: string, input: UpdateFeedInput) {
      const existing = await this.getFeedById(child.id, feedId);
      if (!existing || existing.deletedAt !== null) return null;

      const sets: string[] = [];
      const params: unknown[] = [];
      const add = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      const nextStartedAt = input.startedAt ? new Date(input.startedAt) : null;
      if (nextStartedAt) {
        add('started_at', nextStartedAt.toISOString());
        if (input.cycleDate === undefined) {
          add('cycle_date', computeCycleDate(nextStartedAt, child.timezone, child.dayStartHour));
        }
      }
      if (input.startedAtInferred !== undefined) add('started_at_inferred', input.startedAtInferred);
      if (input.cycleDate !== undefined) add('cycle_date', input.cycleDate);
      if (input.legacySlotCode !== undefined) add('legacy_slot_code', input.legacySlotCode);
      if (input.bottleMl !== undefined) add('bottle_ml', input.bottleMl);
      if (input.notFinishedMl !== undefined) add('not_finished_ml', input.notFinishedMl);
      if (input.leftoverAction !== undefined) add('leftover_action', input.leftoverAction);
      if (input.emesisMl !== undefined) add('emesis_ml', input.emesisMl);
      if (input.parentFeedId !== undefined) add('parent_feed_id', input.parentFeedId);
      if (input.usedCarryover !== undefined) add('used_carryover', input.usedCarryover);
      if (input.carryoverUsedMl !== undefined) add('carryover_used_ml', input.carryoverUsedMl);
      if (input.carryoverExpiredOverride !== undefined) {
        add('carryover_expired_override', input.carryoverExpiredOverride);
      }
      if (input.fortificationKcal !== undefined) add('fortification_kcal', input.fortificationKcal);
      if (input.bottleType !== undefined) add('bottle_type', input.bottleType);
      if (input.nippleType !== undefined) add('nipple_type', input.nippleType);
      if (input.additions !== undefined) add('additions', input.additions);
      if (input.note !== undefined) add('note', input.note);

      if (sets.length === 0) return existing;

      params.push(child.id, feedId);
      const res = await pool.query(
        `UPDATE feeds
         SET ${sets.join(', ')}
         WHERE child_id = $${params.length - 1} AND id = $${params.length} AND deleted_at IS NULL
         RETURNING *`,
        params
      );
      return res.rows[0] ? mapFeedRow(res.rows[0]) : null;
    },

    async softDeleteFeed(childId: string, feedId: string) {
      const res = await pool.query(
        `UPDATE feeds
         SET deleted_at = COALESCE(deleted_at, NOW())
         WHERE child_id = $1 AND id = $2
         RETURNING *`,
        [childId, feedId]
      );
      return res.rows[0] ? mapFeedRow(res.rows[0]) : null;
    },

    async restoreFeed(childId: string, feedId: string) {
      const res = await pool.query(
        `UPDATE feeds
         SET deleted_at = NULL
         WHERE child_id = $1 AND id = $2
         RETURNING *`,
        [childId, feedId]
      );
      return res.rows[0] ? mapFeedRow(res.rows[0]) : null;
    },
  };
}
