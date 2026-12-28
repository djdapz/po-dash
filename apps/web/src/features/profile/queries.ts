import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BootstrapResponse,
  CreateWeightInput,
  UpdateSettingsInput,
  UpdateWeightInput,
} from '@po/shared';
import { QUERY_KEYS } from '../../lib/http';
import { readQueryCache, writeQueryCache } from '../../lib/queryCache';
import {
  clearDismissedWarnings,
  createWeight,
  deleteWeight,
  dismissWarning,
  fetchBootstrap,
  replaceBottleTares,
  updateSettings,
  updateWeight,
} from './api';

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

function useInvalidateFeedsAndBootstrap() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.feedsAll });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.bootstrap });
  };
}

export function useCreateWeight() {
  const invalidate = useInvalidateFeedsAndBootstrap();
  return useMutation({
    mutationFn: (input: CreateWeightInput) => createWeight(input),
    onSuccess: invalidate,
  });
}

export function useUpdateWeight() {
  const invalidate = useInvalidateFeedsAndBootstrap();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateWeightInput }) => updateWeight(id, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteWeight() {
  const invalidate = useInvalidateFeedsAndBootstrap();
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
