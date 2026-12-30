const MOCK_NOW_STORAGE_KEY = 'po-mock-now';
const MOCK_FREEZE_STORAGE_KEY = 'po-mock-freeze';

let cachedRawMock: string | null = null;
let cachedBaseMockMs: number | null = null;
let cachedAnchorRealMs: number | null = null;

export function isDevOrLocalhost(): boolean {
  if (import.meta.env.DEV) return true;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

function safeSessionGet(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, val: string): void {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.setItem(key, val);
  } catch {
    // Ignore restricted storage environments
  }
}

function safeSessionRemove(key: string): void {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.removeItem(key);
  } catch {
    // Ignore restricted storage environments
  }
}

function readUrlParam(name: string): string | null {
  if (typeof window === 'undefined') return null;
  const searchParams = new URLSearchParams(window.location.search);
  const fromSearch = searchParams.get(name);
  if (fromSearch !== null) return fromSearch;
  const hash = window.location.hash;
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
    const fromHash = hashParams.get(name);
    if (fromHash !== null) return fromHash;
  }
  return null;
}

function resolveMockState(): { iso: string; baseMs: number; freeze: boolean } | null {
  if (!isDevOrLocalhost() || typeof window === 'undefined') {
    return null;
  }

  const urlMockNow = readUrlParam('mockNow');
  const urlFreeze = readUrlParam('freezeClock');

  if (urlMockNow !== null) {
    const trimmed = urlMockNow.trim();
    if (trimmed.toLowerCase() === 'clear' || trimmed === '') {
      safeSessionRemove(MOCK_NOW_STORAGE_KEY);
      safeSessionRemove(MOCK_FREEZE_STORAGE_KEY);
      cachedRawMock = null;
      cachedBaseMockMs = null;
      cachedAnchorRealMs = null;
      return null;
    }

    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      safeSessionSet(MOCK_NOW_STORAGE_KEY, trimmed);
      let freeze = false;
      if (urlFreeze !== null) {
        freeze = urlFreeze === '1' || urlFreeze.toLowerCase() === 'true';
        safeSessionSet(MOCK_FREEZE_STORAGE_KEY, freeze ? '1' : '0');
      } else {
        safeSessionRemove(MOCK_FREEZE_STORAGE_KEY);
      }

      if (cachedRawMock !== trimmed || cachedBaseMockMs !== parsed) {
        cachedRawMock = trimmed;
        cachedBaseMockMs = parsed;
        cachedAnchorRealMs = Date.now();
      }
      return { iso: trimmed, baseMs: parsed, freeze };
    }
  }

  const storedMock = safeSessionGet(MOCK_NOW_STORAGE_KEY);
  if (!storedMock) return null;

  const parsed = Date.parse(storedMock);
  if (Number.isNaN(parsed)) {
    safeSessionRemove(MOCK_NOW_STORAGE_KEY);
    return null;
  }

  let freeze = safeSessionGet(MOCK_FREEZE_STORAGE_KEY) === '1';
  if (urlFreeze !== null) {
    freeze = urlFreeze === '1' || urlFreeze.toLowerCase() === 'true';
    safeSessionSet(MOCK_FREEZE_STORAGE_KEY, freeze ? '1' : '0');
  }

  if (cachedRawMock !== storedMock || cachedBaseMockMs !== parsed) {
    cachedRawMock = storedMock;
    cachedBaseMockMs = parsed;
    cachedAnchorRealMs = Date.now();
  }

  return { iso: storedMock, baseMs: parsed, freeze };
}

export function getMockNowIso(): string | null {
  const state = resolveMockState();
  return state ? state.iso : null;
}

export function getNowMs(): number {
  const state = resolveMockState();
  if (!state) return Date.now();
  if (state.freeze) return state.baseMs;
  const anchor = cachedAnchorRealMs ?? Date.now();
  return state.baseMs + (Date.now() - anchor);
}

export function getNow(): Date {
  return new Date(getNowMs());
}
