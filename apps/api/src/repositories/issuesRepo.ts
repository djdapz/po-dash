import type {
  AppIssue,
  CreateIssueInput,
  IssueCategory,
  IssuePriority,
  IssueStatus,
  UpdateIssueInput,
} from '@po/shared';
import { withTransaction, type DbPool } from '../db.js';
import { HttpError, toIso, toIsoOrNull, type IssuesRepository } from './types.js';

function mapIssueRow(row: Record<string, unknown>): AppIssue {
  return {
    id: String(row.id),
    title: String(row.title),
    details: row.details === null || row.details === undefined ? null : String(row.details),
    category: String(row.category) as IssueCategory,
    priority: (row.priority ? String(row.priority) : 'P2') as IssuePriority,
    status: String(row.status) as IssueStatus,
    sortOrder: Number(row.sort_order ?? 0),
    pagePath: row.page_path === null || row.page_path === undefined ? null : String(row.page_path),
    userAgent:
      row.user_agent === null || row.user_agent === undefined ? null : String(row.user_agent),
    screenshotDataUrl:
      row.screenshot_data_url === null || row.screenshot_data_url === undefined
        ? null
        : String(row.screenshot_data_url),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    resolvedAt: toIsoOrNull(row.resolved_at),
    deletedAt: toIsoOrNull(row.deleted_at),
  };
}

export function createPgIssuesRepository(pool: DbPool): IssuesRepository {
  return {
    async listIssues(status?: IssueStatus, priority?: IssuePriority) {
      const params: unknown[] = [];
      let where = 'WHERE deleted_at IS NULL';
      if (status) {
        params.push(status);
        where += ` AND status = $${params.length}`;
      }
      if (priority) {
        params.push(priority);
        where += ` AND priority = $${params.length}`;
      }
      const res = await pool.query(
        `SELECT * FROM app_issues
         ${where}
         ORDER BY
           CASE WHEN status = 'verified' THEN 1 ELSE 0 END ASC,
           CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 ELSE 2 END ASC,
           sort_order ASC,
           created_at ASC,
           id ASC`,
        params
      );
      return res.rows.map(mapIssueRow);
    },

    async createIssue(input: CreateIssueInput) {
      const details = input.details?.trim() ? input.details.trim() : null;
      const pagePath = input.pagePath?.trim() ? input.pagePath.trim() : null;
      const userAgent = input.userAgent?.trim() ? input.userAgent.trim() : null;
      const screenshotDataUrl = input.screenshotDataUrl ?? null;
      const category = input.category ?? 'bug';
      const priority = input.priority ?? 'P2';

      if (input.id) {
        const res = await pool.query(
          `INSERT INTO app_issues (id, title, details, category, priority, sort_order, page_path, user_agent, screenshot_data_url)
           VALUES (
             $1, $2, $3, $4, $5,
             (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM app_issues WHERE deleted_at IS NULL),
             $6, $7, $8
           )
           ON CONFLICT (id) DO NOTHING
           RETURNING *`,
          [input.id, input.title, details, category, priority, pagePath, userAgent, screenshotDataUrl]
        );
        if (res.rows[0]) return mapIssueRow(res.rows[0]);
        const existing = await pool.query('SELECT * FROM app_issues WHERE id = $1 LIMIT 1', [
          input.id,
        ]);
        if (!existing.rows[0]) throw new HttpError(409, 'Issue ID conflict');
        return mapIssueRow(existing.rows[0]);
      }

      const res = await pool.query(
        `INSERT INTO app_issues (title, details, category, priority, sort_order, page_path, user_agent, screenshot_data_url)
         VALUES (
           $1, $2, $3, $4,
           (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM app_issues WHERE deleted_at IS NULL),
           $5, $6, $7
         )
         RETURNING *`,
        [input.title, details, category, priority, pagePath, userAgent, screenshotDataUrl]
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
      if (input.priority !== undefined) add('priority', input.priority);
      if (input.screenshotDataUrl !== undefined) {
        add('screenshot_data_url', input.screenshotDataUrl ?? null);
      }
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
           ORDER BY
             CASE WHEN status = 'verified' THEN 1 ELSE 0 END ASC,
             CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 ELSE 2 END ASC,
             sort_order ASC,
             created_at ASC,
             id ASC`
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
