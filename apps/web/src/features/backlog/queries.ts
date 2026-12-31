import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ISSUE_PRIORITY_ORDER,
  type AppIssue,
  type CreateIssueInput,
  type UpdateIssueInput,
} from '@po/shared';
import { QUERY_KEYS } from '../../lib/http';
import { readQueryCache, writeQueryCache } from '../../lib/queryCache';
import { createIssue, deleteIssue, fetchIssues, reorderIssues, updateIssue } from './api';

function sortIssuesList(items: AppIssue[]): AppIssue[] {
  return [...items].sort((a, b) => {
    const rankDiff = (a.status === 'verified' ? 1 : 0) - (b.status === 'verified' ? 1 : 0);
    if (rankDiff !== 0) return rankDiff;
    const priorityDiff =
      (ISSUE_PRIORITY_ORDER[a.priority] ?? 2) - (ISSUE_PRIORITY_ORDER[b.priority] ?? 2);
    if (priorityDiff !== 0) return priorityDiff;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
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
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: QUERY_KEYS.issues });
      const prev = qc.getQueryData<{ issues: AppIssue[] }>(QUERY_KEYS.issues);
      if (prev) {
        const nextIssues = sortIssuesList(
          prev.issues.map((item) =>
            item.id === id
              ? {
                  ...item,
                  ...(patch.title !== undefined ? { title: patch.title } : {}),
                  ...(patch.details !== undefined ? { details: patch.details } : {}),
                  ...(patch.category !== undefined ? { category: patch.category } : {}),
                  ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
                  ...(patch.status !== undefined ? { status: patch.status } : {}),
                }
              : item,
          ),
        );
        qc.setQueryData<{ issues: AppIssue[] }>(QUERY_KEYS.issues, { issues: nextIssues });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(QUERY_KEYS.issues, ctx.prev);
      }
    },
    onSuccess: ({ issue }) => {
      const prev = qc.getQueryData<{ issues: AppIssue[] }>(QUERY_KEYS.issues);
      if (prev) {
        const nextIssues = sortIssuesList(
          prev.issues.map((item) => (item.id === issue.id ? issue : item)),
        );
        qc.setQueryData<{ issues: AppIssue[] }>(QUERY_KEYS.issues, { issues: nextIssues });
      }
    },
    onSettled: () => {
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
        const nextIssues = sortIssuesList(
          prev.issues.map((item) =>
            orderMap.has(item.id) ? { ...item, sortOrder: orderMap.get(item.id)! } : item,
          ),
        );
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
