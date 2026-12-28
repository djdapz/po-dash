import type { AppIssue, CreateIssueInput, IssueStatus, UpdateIssueInput } from '@po/shared';
import { apiJson } from '../../lib/http';

export function fetchIssues(status?: IssueStatus): Promise<{ issues: AppIssue[] }> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiJson<{ issues: AppIssue[] }>(`/api/issues${qs}`);
}

export function createIssue(input: CreateIssueInput): Promise<{ issue: AppIssue }> {
  return apiJson<{ issue: AppIssue }>('/api/issues', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateIssue(id: string, patch: UpdateIssueInput): Promise<{ issue: AppIssue }> {
  return apiJson<{ issue: AppIssue }>(`/api/issues/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteIssue(id: string): Promise<{ issue: AppIssue }> {
  return apiJson<{ issue: AppIssue }>(`/api/issues/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function reorderIssues(issueIds: string[]): Promise<{ issues: AppIssue[] }> {
  return apiJson<{ issues: AppIssue[] }>('/api/issues/reorder', {
    method: 'PUT',
    body: JSON.stringify({ issueIds }),
  });
}
