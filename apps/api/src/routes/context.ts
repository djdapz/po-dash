import type { ChildProfile } from '@po/shared';
import { HttpError, type PoRepository } from '../repositories/index.js';

export interface RouteContext {
  repo: PoRepository;
  resolveChild: () => Promise<ChildProfile>;
  getCached: <T>(key: string) => T | null;
  setCached: (key: string, payload: unknown) => void;
  invalidateReadCache: () => void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(id: string, label: string): string {
  if (!UUID_RE.test(id)) {
    throw new HttpError(400, `Invalid ${label} UUID`);
  }
  return id;
}
