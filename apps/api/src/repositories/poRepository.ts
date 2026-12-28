import {
  computeCycleDate,
  type AppIssue,
  type BottleTare,
  type ChildProfile,
  type CreateFeedInput,
  type CreateIssueInput,
  type CreateWeightInput,
  type FeedRecord,
  type IssueCategory,
  type IssueStatus,
  type LeftoverAction,
  type ReplaceBottleTaresInput,
  type StickyLeftoverAction,
  type UpdateFeedInput,
  type UpdateIssueInput,
  type UpdateSettingsInput,
  type UpdateWeightInput,
  type WeightLog,
} from '@po/shared';
import { withTransaction, type DbPool } from '../db.js';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface CreateFeedResult {
  feed: FeedRecord;
  created: boolean;
}

export interface PoRepository {
  ping(): Promise<void>;
  getChildBySlug(slug: string): Promise<ChildProfile | null>;
  listFeeds(childId: string): Promise<FeedRecord[]>;
  getFeedById(childId: string, feedId: string): Promise<FeedRecord | null>;
  createFeed(child: ChildProfile, input: CreateFeedInput): Promise<CreateFeedResult>;
  updateFeed(
    child: ChildProfile,
    feedId: string,
    input: UpdateFeedInput
  ): Promise<FeedRecord | null>;
  softDeleteFeed(childId: string, feedId: string): Promise<FeedRecord | null>;
  restoreFeed(childId: string, feedId: string): Promise<FeedRecord | null>;
  listWeights(childId: string): Promise<WeightLog[]>;
  createWeight(childId: string, input: CreateWeightInput): Promise<WeightLog>;
  updateWeight(
    childId: string,
    weightId: string,
    input: UpdateWeightInput
  ): Promise<WeightLog | null>;
  softDeleteWeight(childId: string, weightId: string): Promise<WeightLog | null>;
  updateSettings(childId: string, input: UpdateSettingsInput): Promise<ChildProfile | null>;
  listBottleTares(childId: string): Promise<BottleTare[]>;
  replaceBottleTares(
    childId: string,
    input: ReplaceBottleTaresInput
  ): Promise<BottleTare[]>;
  listDismissedWarnings(childId: string): Promise<string[]>;
  dismissWarning(childId: string, key: string): Promise<void>;
  restoreWarning(childId: string, key: string): Promise<void>;
  clearDismissedWarnings(childId: string): Promise<void>;
  listIssues(status?: IssueStatus): Promise<AppIssue[]>;
  createIssue(input: CreateIssueInput): Promise<AppIssue>;
  updateIssue(issueId: string, input: UpdateIssueInput): Promise<AppIssue | null>;
  reorderIssues(issueIds: string[]): Promise<AppIssue[]>;
  softDeleteIssue(issueId: string): Promise<AppIssue | null>;
}

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return new Date(String(val)).toISOString();
}

function toIsoOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toIso(val);
}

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
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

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

function mapIssueRow(row: Record<string, unknown>): AppIssue {
  return {
    id: String(row.id),
    title: String(row.title),
    details: row.details === null || row.details === undefined ? null : String(row.details),
    category: String(row.category) as IssueCategory,
    status: String(row.status) as IssueStatus,
    sortOrder: Number(row.sort_order ?? 0),
    pagePath: row.page_path === null || row.page_path === undefined ? null : String(row.page_path),
    userAgent:
      row.user_agent === null || row.user_agent === undefined ? null : String(row.user_agent),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    resolvedAt: toIsoOrNull(row.resolved_at),
    deletedAt: toIsoOrNull(row.deleted_at),
  };
}

export function createPgRepository(pool: DbPool): PoRepository {
  return {
    async ping() {
      await pool.query('SELECT 1');
    },

    async getChildBySlug(slug: string) {
      const res = await pool.query('SELECT * FROM children WHERE slug = $1 LIMIT 1', [slug]);
      return res.rows[0] ? mapChildRow(res.rows[0]) : null;
    },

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
      const measuredAt = input.measuredAt ? new Date(input.measuredAt).toISOString() : new Date().toISOString();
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

    async listIssues(status?: IssueStatus) {
      const params: unknown[] = [];
      let where = 'WHERE deleted_at IS NULL';
      if (status) {
        params.push(status);
        where += ` AND status = $${params.length}`;
      }
      const res = await pool.query(
        `SELECT * FROM app_issues
         ${where}
         ORDER BY CASE WHEN status = 'verified' THEN 1 ELSE 0 END ASC, sort_order ASC, created_at ASC, id ASC`,
        params
      );
      return res.rows.map(mapIssueRow);
    },

    async createIssue(input: CreateIssueInput) {
      const details = input.details?.trim() ? input.details.trim() : null;
      const pagePath = input.pagePath?.trim() ? input.pagePath.trim() : null;
      const userAgent = input.userAgent?.trim() ? input.userAgent.trim() : null;
      const category = input.category ?? 'bug';

      if (input.id) {
        const res = await pool.query(
          `INSERT INTO app_issues (id, title, details, category, sort_order, page_path, user_agent)
           VALUES (
             $1, $2, $3, $4,
             (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM app_issues WHERE deleted_at IS NULL),
             $5, $6
           )
           ON CONFLICT (id) DO NOTHING
           RETURNING *`,
          [input.id, input.title, details, category, pagePath, userAgent]
        );
        if (res.rows[0]) return mapIssueRow(res.rows[0]);
        const existing = await pool.query('SELECT * FROM app_issues WHERE id = $1 LIMIT 1', [
          input.id,
        ]);
        if (!existing.rows[0]) throw new HttpError(409, 'Issue ID conflict');
        return mapIssueRow(existing.rows[0]);
      }

      const res = await pool.query(
        `INSERT INTO app_issues (title, details, category, sort_order, page_path, user_agent)
         VALUES (
           $1, $2, $3,
           (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM app_issues WHERE deleted_at IS NULL),
           $4, $5
         )
         RETURNING *`,
        [input.title, details, category, pagePath, userAgent]
      );
      if (!res.rows[0]) throw new HttpError(500, 'Failed to create issue');
      return mapIssueRow(res.rows[0]);
    },

    async updateIssue(issueId: string, input: UpdateIssueInput) {
      const existingRes = await pool.query(
        'SELECT * FROM app_issues WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
        [issueId]
      );
      if (!existingRes.rows[0]) return null;
      const existing = mapIssueRow(existingRes.rows[0]);

      const sets: string[] = [];
      const params: unknown[] = [];
      const add = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (input.title !== undefined) add('title', input.title);
      if (input.details !== undefined) {
        add('details', input.details?.trim() ? input.details.trim() : null);
      }
      if (input.category !== undefined) add('category', input.category);
      if (input.status !== undefined) {
        add('status', input.status);
        if (input.status === 'verified') {
          sets.push('resolved_at = COALESCE(resolved_at, NOW())');
        } else {
          sets.push('resolved_at = NULL');
        }
      }

      if (sets.length === 0) return existing;

      params.push(issueId);
      const res = await pool.query(
        `UPDATE app_issues
         SET ${sets.join(', ')}
         WHERE id = $${params.length} AND deleted_at IS NULL
         RETURNING *`,
        params
      );
      return res.rows[0] ? mapIssueRow(res.rows[0]) : null;
    },

    async reorderIssues(issueIds: string[]) {
      return withTransaction(pool, async (client) => {
        for (let i = 0; i < issueIds.length; i++) {
          await client.query(
            'UPDATE app_issues SET sort_order = $1 WHERE id = $2 AND deleted_at IS NULL',
            [(i + 1) * 10, issueIds[i]]
          );
        }
        const res = await client.query(
          `SELECT * FROM app_issues
           WHERE deleted_at IS NULL
           ORDER BY CASE WHEN status = 'verified' THEN 1 ELSE 0 END ASC, sort_order ASC, created_at ASC, id ASC`
        );
        return res.rows.map(mapIssueRow);
      });
    },

    async softDeleteIssue(issueId: string) {
      const res = await pool.query(
        `UPDATE app_issues
         SET deleted_at = COALESCE(deleted_at, NOW())
         WHERE id = $1
         RETURNING *`,
        [issueId]
      );
      return res.rows[0] ? mapIssueRow(res.rows[0]) : null;
    },
  };
}
