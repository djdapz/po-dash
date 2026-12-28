import crypto from 'node:crypto';
import type { AppIssue, CreateIssueInput, IssueStatus, UpdateIssueInput } from '@po/shared';
import type { IssuesRepository } from '../../src/repositories/types.js';
import type { InMemoryStore } from './state.js';

function sortIssues(items: AppIssue[]): AppIssue[] {
  return items
    .sort((a, b) => {
      const rankDiff = (a.status === 'verified' ? 1 : 0) - (b.status === 'verified' ? 1 : 0);
      if (rankDiff !== 0) return rankDiff;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    })
    .map((item) => ({ ...item }));
}

export function createInMemoryIssuesRepository(store: InMemoryStore): IssuesRepository {
  const { issues } = store;

  return {
    async listIssues(status?: IssueStatus) {
      return sortIssues(
        Array.from(issues.values()).filter(
          (item) => item.deletedAt === null && (!status || item.status === status)
        )
      );
    },

    async createIssue(input: CreateIssueInput) {
      if (input.id && issues.has(input.id)) {
        return { ...issues.get(input.id)! };
      }
      const ts = new Date().toISOString();
      const maxOrder = Array.from(issues.values())
        .filter((item) => item.deletedAt === null)
        .reduce((max, item) => Math.max(max, item.sortOrder), 0);
      const record: AppIssue = {
        id: input.id ?? crypto.randomUUID(),
        title: input.title,
        details: input.details?.trim() ? input.details.trim() : null,
        category: input.category ?? 'bug',
        status: 'new',
        sortOrder: maxOrder + 10,
        pagePath: input.pagePath?.trim() ? input.pagePath.trim() : null,
        userAgent: input.userAgent?.trim() ? input.userAgent.trim() : null,
        createdAt: ts,
        updatedAt: ts,
        resolvedAt: null,
        deletedAt: null,
      };
      issues.set(record.id, record);
      return { ...record };
    },

    async reorderIssues(issueIds: string[]) {
      const ts = new Date().toISOString();
      for (let i = 0; i < issueIds.length; i++) {
        const existing = issues.get(issueIds[i]);
        if (existing && existing.deletedAt === null) {
          existing.sortOrder = (i + 1) * 10;
          existing.updatedAt = ts;
        }
      }
      return sortIssues(Array.from(issues.values()).filter((item) => item.deletedAt === null));
    },

    async updateIssue(issueId: string, input: UpdateIssueInput) {
      const existing = issues.get(issueId);
      if (!existing || existing.deletedAt !== null) return null;
      const nextStatus = input.status ?? existing.status;
      const ts = new Date().toISOString();
      const updated: AppIssue = {
        ...existing,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.details !== undefined
          ? { details: input.details?.trim() ? input.details.trim() : null }
          : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        status: nextStatus,
        resolvedAt:
          input.status === 'verified'
            ? (existing.resolvedAt ?? ts)
            : input.status !== undefined
              ? null
              : existing.resolvedAt,
        updatedAt: ts,
      };
      issues.set(issueId, updated);
      return { ...updated };
    },

    async softDeleteIssue(issueId: string) {
      const existing = issues.get(issueId);
      if (!existing) return null;
      existing.deletedAt = existing.deletedAt ?? new Date().toISOString();
      return { ...existing };
    },
  };
}
