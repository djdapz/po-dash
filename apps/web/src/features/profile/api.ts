import type {
  BootstrapResponse,
  BottleTare,
  ChildProfile,
  CreateWeightInput,
  UpdateSettingsInput,
  UpdateWeightInput,
  WeightLog,
} from '@po/shared';
import { apiJson } from '../../lib/http';

export function fetchBootstrap(): Promise<BootstrapResponse> {
  return apiJson<BootstrapResponse>('/api/bootstrap');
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
