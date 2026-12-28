import type {
  ComputedFeed,
  CreateFeedInput,
  DailySummary,
  FeedRecord,
  UpdateFeedInput,
} from '@po/shared';
import { API_BASE, apiJson } from '../../lib/http';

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

export function getExportCsvUrl(): string {
  return `${API_BASE}/api/export.csv`;
}
