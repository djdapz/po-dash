import type {
  CreateSleepInput,
  SleepLog,
  SleepLogsResponse,
  UpdateSleepInput,
} from '@po/shared';
import { apiJson } from '../../lib/http';

export function fetchSleepLogs(days = 14): Promise<SleepLogsResponse> {
  return apiJson<SleepLogsResponse>(`/api/sleep?days=${days}`);
}

export function createSleepLog(input: CreateSleepInput): Promise<{ sleepLog: SleepLog }> {
  return apiJson<{ sleepLog: SleepLog }>('/api/sleep', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateSleepLog(
  id: string,
  patch: UpdateSleepInput
): Promise<{ sleepLog: SleepLog }> {
  return apiJson<{ sleepLog: SleepLog }>(`/api/sleep/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteSleepLog(id: string): Promise<{ sleepLog: SleepLog }> {
  return apiJson<{ sleepLog: SleepLog }>(`/api/sleep/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function restoreSleepLog(id: string): Promise<{ sleepLog: SleepLog }> {
  return apiJson<{ sleepLog: SleepLog }>(`/api/sleep/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
}
