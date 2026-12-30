import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateSleepInput, SleepLogsResponse, UpdateSleepInput } from '@po/shared';
import { QUERY_KEYS } from '../../lib/http';
import { readQueryCache, writeQueryCache } from '../../lib/queryCache';
import {
  createSleepLog,
  deleteSleepLog,
  fetchSleepLogs,
  restoreSleepLog,
  updateSleepLog,
} from './api';

export function useSleepLogs(days = 14) {
  const cacheKey = `sleep:${days}`;
  return useQuery({
    queryKey: [...QUERY_KEYS.sleepLogs, days],
    queryFn: async () => {
      const data = await fetchSleepLogs(days);
      writeQueryCache(cacheKey, data);
      return data;
    },
    initialData: () => readQueryCache<SleepLogsResponse>(cacheKey)?.data,
    initialDataUpdatedAt: () => readQueryCache<SleepLogsResponse>(cacheKey)?.updatedAt,
    staleTime: 15_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
}

function useInvalidateSleep() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.sleepLogs });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
  };
}

export function useCreateSleep() {
  const invalidate = useInvalidateSleep();
  return useMutation({
    mutationFn: (input: CreateSleepInput) => createSleepLog(input),
    onSuccess: invalidate,
  });
}

export function useUpdateSleep() {
  const invalidate = useInvalidateSleep();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateSleepInput }) => updateSleepLog(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteSleep() {
  const invalidate = useInvalidateSleep();
  return useMutation({
    mutationFn: (id: string) => deleteSleepLog(id),
    onSuccess: invalidate,
  });
}

export function useRestoreSleep() {
  const invalidate = useInvalidateSleep();
  return useMutation({
    mutationFn: (id: string) => restoreSleepLog(id),
    onSuccess: invalidate,
  });
}
