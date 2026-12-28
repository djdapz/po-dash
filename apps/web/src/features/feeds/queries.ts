import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateFeedInput, UpdateFeedInput } from '@po/shared';
import { QUERY_KEYS } from '../../lib/http';
import { readQueryCache, writeQueryCache } from '../../lib/queryCache';
import {
  createFeed,
  deleteFeed,
  fetchFeeds,
  restoreFeed,
  updateFeed,
  type FeedsResponse,
} from './api';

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

function useInvalidateFeedsAndBootstrap() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.feedsAll });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
  };
}

export function useCreateFeed() {
  const invalidate = useInvalidateFeedsAndBootstrap();
  return useMutation({
    mutationFn: (input: CreateFeedInput) => createFeed(input),
    onSuccess: invalidate,
  });
}

export function useUpdateFeed() {
  const invalidate = useInvalidateFeedsAndBootstrap();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateFeedInput }) => updateFeed(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteFeed() {
  const invalidate = useInvalidateFeedsAndBootstrap();
  return useMutation({
    mutationFn: (id: string) => deleteFeed(id),
    onSuccess: invalidate,
  });
}

export function useRestoreFeed() {
  const invalidate = useInvalidateFeedsAndBootstrap();
  return useMutation({
    mutationFn: (id: string) => restoreFeed(id),
    onSuccess: invalidate,
  });
}
