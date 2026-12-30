import crypto from 'node:crypto';
import {
  computeCycleDate,
  type ChildProfile,
  type CreateSleepInput,
  type SleepLog,
  type UpdateSleepInput,
} from '@po/shared';
import { HttpError, type SleepRepository } from '../../src/repositories/types.js';
import type { InMemoryStore } from './state.js';

export function createInMemorySleepRepository(store: InMemoryStore): SleepRepository {
  const { sleepLogs } = store;

  return {
    async listSleepLogs(childId: string, limitDays = 14) {
      const cutoff = Date.now() - Math.max(1, limitDays) * 86_400_000;
      return Array.from(sleepLogs.values())
        .filter((s) => s.childId === childId && !s.deletedAt && Date.parse(s.startedAt) >= cutoff)
        .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
        .map((s) => ({ ...s }));
    },

    async getSleepLogById(childId: string, sleepId: string) {
      const found = sleepLogs.get(sleepId);
      if (!found || found.childId !== childId || found.deletedAt) return null;
      return { ...found };
    },

    async createSleepLog(child: ChildProfile, input: CreateSleepInput) {
      if (input.id && sleepLogs.has(input.id)) {
        return { ...sleepLogs.get(input.id)! };
      }
      const startedAtIso = new Date(input.startedAt).toISOString();
      const effectiveEndedAt =
        input.kind === 'day_wake'
          ? startedAtIso
          : input.endedAt
            ? new Date(input.endedAt).toISOString()
            : null;
      const startMs = Date.parse(startedAtIso);

      const cycleDate = computeCycleDate(new Date(startedAtIso), child.timezone, child.dayStartHour);
      if (input.kind === 'day_wake') {
        for (const s of sleepLogs.values()) {
          if (s.childId === child.id && !s.deletedAt && s.kind === 'day_wake' && s.cycleDate === cycleDate) {
            s.deletedAt = new Date().toISOString();
            s.updatedAt = s.deletedAt;
          }
        }
      }
      if (input.kind === 'day_wake' || effectiveEndedAt === null) {
        for (const s of sleepLogs.values()) {
          if (
            s.childId === child.id &&
            !s.deletedAt &&
            (s.kind === 'nap' || s.kind === 'night') &&
            s.endedAt === null &&
            Date.parse(s.startedAt) <= startMs
          ) {
            const openMs = startMs - Date.parse(s.startedAt);
            const cappedEndIso =
              s.kind === 'nap' && openMs > 3 * 3600_000
                ? new Date(Date.parse(s.startedAt) + 90 * 60_000).toISOString()
                : startedAtIso;
            s.endedAt = cappedEndIso;
            s.updatedAt = new Date().toISOString();
          }
        }
      }

      const id = input.id ?? crypto.randomUUID();
      const now = new Date().toISOString();
      const record: SleepLog = {
        id,
        childId: child.id,
        kind: input.kind,
        cycleDate,
        startedAt: startedAtIso,
        endedAt: effectiveEndedAt,
        note: input.note ?? null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      sleepLogs.set(id, record);
      return { ...record };
    },

    async updateSleepLog(child: ChildProfile, sleepId: string, input: UpdateSleepInput) {
      const existing = sleepLogs.get(sleepId);
      if (!existing || existing.childId !== child.id || existing.deletedAt) return null;

      const nextKind = input.kind ?? existing.kind;
      const nextStartedAt = input.startedAt
        ? new Date(input.startedAt).toISOString()
        : existing.startedAt;
      const nextEndedAt =
        nextKind === 'day_wake'
          ? nextStartedAt
          : input.endedAt !== undefined
            ? input.endedAt
              ? new Date(input.endedAt).toISOString()
              : null
            : existing.endedAt;

      if (nextEndedAt && Date.parse(nextEndedAt) < Date.parse(nextStartedAt)) {
        throw new HttpError(400, 'endedAt must be greater than or equal to startedAt');
      }

      existing.kind = nextKind;
      existing.startedAt = nextStartedAt;
      existing.endedAt = nextEndedAt;
      existing.cycleDate = computeCycleDate(
        new Date(nextStartedAt),
        child.timezone,
        child.dayStartHour
      );
      if (input.note !== undefined) existing.note = input.note;
      existing.updatedAt = new Date().toISOString();
      return { ...existing };
    },

    async softDeleteSleepLog(childId: string, sleepId: string) {
      const existing = sleepLogs.get(sleepId);
      if (!existing || existing.childId !== childId) return null;
      existing.deletedAt = existing.deletedAt ?? new Date().toISOString();
      return { ...existing };
    },

    async restoreSleepLog(childId: string, sleepId: string) {
      const existing = sleepLogs.get(sleepId);
      if (!existing || existing.childId !== childId) return null;
      existing.deletedAt = null;
      return { ...existing };
    },
  };
}
