export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export const QUERY_KEYS = {
  bootstrap: ['bootstrap'] as const,
  feedsAll: ['feeds'] as const,
  feeds: (range: '7' | '14' | 'all') => ['feeds', range] as const,
  issues: ['issues'] as const,
  sleepLogs: ['sleep'] as const,
};

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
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
      const data = (await res.json()) as {
        error?: string;
        issues?: { path: string; message: string }[];
      };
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
