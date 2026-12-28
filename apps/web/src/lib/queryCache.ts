const CACHE_PREFIX = 'po-cache-v1:';
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface CachedEnvelope<T> {
  data: T;
  updatedAt: number;
}

export function readQueryCache<T>(
  key: string,
  maxAgeMs = DEFAULT_MAX_AGE_MS
): CachedEnvelope<T> | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedEnvelope<T>>;
    if (
      !parsed ||
      typeof parsed.updatedAt !== 'number' ||
      !('data' in parsed) ||
      parsed.data === undefined
    ) {
      return null;
    }
    if (Date.now() - parsed.updatedAt > maxAgeMs) {
      window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
      return null;
    }
    return { data: parsed.data as T, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}

export function writeQueryCache<T>(key: string, data: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const envelope: CachedEnvelope<T> = { data, updatedAt: Date.now() };
    window.localStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(envelope));
  } catch {
    // Ignore quota or private-browsing storage errors
  }
}

export function clearQueryCache(key: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
  } catch {
    // Ignore storage errors
  }
}
