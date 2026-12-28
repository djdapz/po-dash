import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AppIssue,
  CreateFeedInput,
  CreateIssueInput,
  CreateWeightInput,
  UpdateFeedInput,
  UpdateIssueInput,
  UpdateSettingsInput,
  UpdateWeightInput,
} from '@po/shared';
import {
  clearDismissedWarnings,
  createFeed,
  createIssue,
  createWeight,
  deleteFeed,
  deleteIssue,
  deleteWeight,
  dismissWarning,
  fetchBootstrap,
  fetchFeeds,
  fetchIssues,
  reorderIssues,
  replaceBottleTares,
  restoreFeed,
  updateFeed,
  updateIssue,
  updateSettings,
  updateWeight,
  type FeedsResponse,
} from './api';
import type { BootstrapResponse } from '@po/shared';
import { readQueryCache, writeQueryCache } from './queryCache';

export const QUERY_KEYS = {
  bootstrap: ['bootstrap'] as const,
  feedsAll: ['feeds'] as const,
  feeds: (range: '7' | '14' | 'all') => ['feeds', range] as const,
  issues: ['issues'] as const,
};

export function useBootstrap() {
  const cacheKey = 'bootstrap';
  return useQuery({
    queryKey: QUERY_KEYS.bootstrap,
    queryFn: async () => {
      const data = await fetchBootstrap();
      writeQueryCache(cacheKey, data);
      return data;
    },
    initialData: () => readQueryCache<BootstrapResponse>(cacheKey)?.data,
    initialDataUpdatedAt: () => readQueryCache<BootstrapResponse>(cacheKey)?.updatedAt,
    staleTime: 30_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
}

export function useFeeds(range: '7' | '14' | 'all' = 'all') {
  const cacheKey = `feeds:${range}`;
  return useQuery({
    queryKey: QUERY_KEYS.feeds(range),
    queryFn: async () => {
      const data = await fetchFeeds(range);
      writeQueryCache(cacheKey, data);
      return data;
    },
    initialData: () => readQueryCache<FeedsResponse>(cacheKey)?.data,
    initialDataUpdatedAt: () => readQueryCache<FeedsResponse>(cacheKey)?.updatedAt,
    staleTime: 15_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
}

function useInvalidateAll() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.feedsAll });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
  };
}

export function useCreateFeed() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (input: CreateFeedInput) => createFeed(input),
    onSuccess: invalidate,
  });
}

export function useUpdateFeed() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateFeedInput }) => updateFeed(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteFeed() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (id: string) => deleteFeed(id),
    onSuccess: invalidate,
  });
}

export function useRestoreFeed() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (id: string) => restoreFeed(id),
    onSuccess: invalidate,
  });
}

export function useCreateWeight() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (input: CreateWeightInput) => createWeight(input),
    onSuccess: invalidate,
  });
}

export function useUpdateWeight() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateWeightInput }) => updateWeight(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteWeight() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (id: string) => deleteWeight(id),
    onSuccess: invalidate,
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateSettingsInput) => updateSettings(patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
    },
  });
}

export function useReplaceBottleTares() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tares: Array<{ label: string; tareGrams: number; sortOrder?: number }>) =>
      replaceBottleTares(tares),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
    },
  });
}

export function useDismissWarning() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => dismissWarning(key),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
    },
  });
}

export function useClearDismissedWarnings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => clearDismissedWarnings(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
    },
  });
}

export function useIssues() {
  const cacheKey = 'issues';
  return useQuery({
    queryKey: QUERY_KEYS.issues,
    queryFn: async () => {
      const data = await fetchIssues();
      writeQueryCache(cacheKey, data);
      return data;
    },
    initialData: () => readQueryCache<{ issues: AppIssue[] }>(cacheKey)?.data,
    initialDataUpdatedAt: () => readQueryCache<{ issues: AppIssue[] }>(cacheKey)?.updatedAt,
    staleTime: 15_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
}

export function useCreateIssue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateIssueInput) => createIssue(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.issues });
    },
  });
}

export function useUpdateIssue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateIssueInput }) => updateIssue(id, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.issues });
    },
  });
}

export function useDeleteIssue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteIssue(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.issues });
    },
  });
}

export function useReorderIssues() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (issueIds: string[]) => reorderIssues(issueIds),
    onMutate: async (issueIds: string[]) => {
      await qc.cancelQueries({ queryKey: QUERY_KEYS.issues });
      const prev = qc.getQueryData<{ issues: AppIssue[] }>(QUERY_KEYS.issues);
      if (prev) {
        const orderMap = new Map(issueIds.map((id, idx) => [id, (idx + 1) * 10]));
        const nextIssues = prev.issues
          .map((item) =>
            orderMap.has(item.id) ? { ...item, sortOrder: orderMap.get(item.id)! } : item
          )
          .sort((a, b) => {
            const rankDiff = (a.status === 'verified' ? 1 : 0) - (b.status === 'verified' ? 1 : 0);
            if (rankDiff !== 0) return rankDiff;
            if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
            const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
            if (timeDiff !== 0) return timeDiff;
            return a.id.localeCompare(b.id);
          });
        qc.setQueryData<{ issues: AppIssue[] }>(QUERY_KEYS.issues, { issues: nextIssues });
      }
      return { prev };
    },
    onError: (_err, _issueIds, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(QUERY_KEYS.issues, ctx.prev);
      }
    },
    onSuccess: (data) => {
      qc.setQueryData(QUERY_KEYS.issues, data);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.issues });
    },
  });
}
