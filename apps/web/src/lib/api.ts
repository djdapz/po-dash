import type {
  AppIssue,
  BootstrapResponse,
  BottleTare,
  ChildProfile,
  ComputedFeed,
  CreateFeedInput,
  CreateIssueInput,
  CreateWeightInput,
  DailySummary,
  FeedRecord,
  IssueStatus,
  UpdateFeedInput,
  UpdateIssueInput,
  UpdateSettingsInput,
  UpdateWeightInput,
  WeightLog,
} from '@po/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export interface FeedsResponse {
  childSlug: string;
  range: string;
  feeds: ComputedFeed[];
  daily: DailySummary[];
}

export interface CreateFeedResponse {
  feed: FeedRecord;
  created: boolean;
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string; issues?: { path: string; message: string }[] };
      if (data.error) {
        message = data.issues?.length
          ? `${data.error}: ${data.issues.map((i) => `${i.path || 'input'} ${i.message}`).join(', ')}`
          : data.error;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export function fetchBootstrap(): Promise<BootstrapResponse> {
  return apiJson<BootstrapResponse>('/api/bootstrap');
}

export function fetchFeeds(days: '7' | '14' | 'all' = 'all'): Promise<FeedsResponse> {
  return apiJson<FeedsResponse>(`/api/feeds?days=${encodeURIComponent(days)}`);
}

export function createFeed(input: CreateFeedInput): Promise<CreateFeedResponse> {
  return apiJson<CreateFeedResponse>('/api/feeds', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateFeed(id: string, patch: UpdateFeedInput): Promise<{ feed: FeedRecord }> {
  return apiJson<{ feed: FeedRecord }>(`/api/feeds/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteFeed(id: string): Promise<{ feed: FeedRecord }> {
  return apiJson<{ feed: FeedRecord }>(`/api/feeds/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function restoreFeed(id: string): Promise<{ feed: FeedRecord }> {
  return apiJson<{ feed: FeedRecord }>(`/api/feeds/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
}

export function createWeight(input: CreateWeightInput): Promise<{ weight: WeightLog }> {
  return apiJson<{ weight: WeightLog }>('/api/weights', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateWeight(
  id: string,
  patch: UpdateWeightInput
): Promise<{ weight: WeightLog }> {
  return apiJson<{ weight: WeightLog }>(`/api/weights/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteWeight(id: string): Promise<{ weight: WeightLog }> {
  return apiJson<{ weight: WeightLog }>(`/api/weights/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function updateSettings(patch: UpdateSettingsInput): Promise<{ child: ChildProfile }> {
  return apiJson<{ child: ChildProfile }>('/api/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function replaceBottleTares(
  tares: Array<{ label: string; tareGrams: number; sortOrder?: number }>
): Promise<{ bottleTares: BottleTare[] }> {
  return apiJson<{ bottleTares: BottleTare[] }>('/api/bottle-tares', {
    method: 'PUT',
    body: JSON.stringify({ tares }),
  });
}

export function dismissWarning(key: string): Promise<{ key: string; dismissed: boolean }> {
  return apiJson<{ key: string; dismissed: boolean }>(
    `/api/dismissed-warnings/${encodeURIComponent(key)}`,
    { method: 'PUT' }
  );
}

export function clearDismissedWarnings(): Promise<{ cleared: boolean }> {
  return apiJson<{ cleared: boolean }>('/api/dismissed-warnings', {
    method: 'DELETE',
  });
}

export function getExportCsvUrl(): string {
  return `${API_BASE}/api/export.csv`;
}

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
