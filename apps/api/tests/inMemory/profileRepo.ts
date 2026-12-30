import crypto from 'node:crypto';
import type {
  CreateWeightInput,
  ReplaceBottleTaresInput,
  UpdateSettingsInput,
  UpdateWeightInput,
  WeightLog,
} from '@po/shared';
import type { ProfileRepository } from '../../src/repositories/types.js';
import type { InMemoryStore } from './state.js';

export function createInMemoryProfileRepository(store: InMemoryStore): ProfileRepository {
  const { child, weights, dismissed } = store;

  return {
    async getChildBySlug(slug: string) {
      return slug === child.slug ? { ...child } : null;
    },

    async listWeights(childId: string) {
      return Array.from(weights.values())
        .filter((w) => w.childId === childId && w.deletedAt === null)
        .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
    },

    async createWeight(childId: string, input: CreateWeightInput) {
      const id = input.id ?? crypto.randomUUID();
      const record: WeightLog = {
        id,
        childId,
        measuredAt: input.measuredAt
          ? new Date(input.measuredAt).toISOString()
          : new Date().toISOString(),
        weightGrams: input.weightGrams,
        source: input.source ?? null,
        note: input.note ?? null,
        createdAt: new Date().toISOString(),
        deletedAt: null,
        createdBy: null,
      };
      weights.set(id, record);
      return { ...record };
    },

    async updateWeight(childId: string, weightId: string, input: UpdateWeightInput) {
      const existing = weights.get(weightId);
      if (!existing || existing.childId !== childId || existing.deletedAt !== null) return null;
      if (input.measuredAt !== undefined) {
        existing.measuredAt = new Date(input.measuredAt).toISOString();
      }
      if (input.weightGrams !== undefined) existing.weightGrams = input.weightGrams;
      if (input.source !== undefined) existing.source = input.source;
      if (input.note !== undefined) existing.note = input.note;
      return { ...existing };
    },

    async softDeleteWeight(childId: string, weightId: string) {
      const existing = weights.get(weightId);
      if (!existing || existing.childId !== childId) return null;
      existing.deletedAt = existing.deletedAt ?? new Date().toISOString();
      return { ...existing };
    },

    async updateSettings(childId: string, input: UpdateSettingsInput) {
      if (childId !== child.id) return null;
      if (input.nicuDailyGoalMl !== undefined) child.nicuDailyGoalMl = input.nicuDailyGoalMl;
      if (input.overnightFeedsPlanned !== undefined) {
        child.overnightFeedsPlanned = input.overnightFeedsPlanned;
      }
      if (input.defaultBottleMl !== undefined) child.defaultBottleMl = input.defaultBottleMl;
      if (input.defaultLeftoverAction !== undefined) {
        child.defaultLeftoverAction = input.defaultLeftoverAction;
      }
      if (input.defaultFortificationKcal !== undefined) {
        child.defaultFortificationKcal = input.defaultFortificationKcal;
      }
      if (input.defaultBottleType !== undefined) child.defaultBottleType = input.defaultBottleType;
      if (input.defaultNippleType !== undefined) child.defaultNippleType = input.defaultNippleType;
      if (input.scheduleWakeMin !== undefined) child.scheduleWakeMin = input.scheduleWakeMin;
      if (input.scheduleLastFeedMin !== undefined) {
        child.scheduleLastFeedMin = input.scheduleLastFeedMin;
      }
      if (input.scheduleAsleepMin !== undefined) child.scheduleAsleepMin = input.scheduleAsleepMin;
      if (input.scheduleNightFeed1Min !== undefined) {
        child.scheduleNightFeed1Min = input.scheduleNightFeed1Min;
      }
      if (input.scheduleNightFeed2Min !== undefined) {
        child.scheduleNightFeed2Min = input.scheduleNightFeed2Min;
      }
      if (input.scheduleBaseWakeWindowMin !== undefined) {
        child.scheduleBaseWakeWindowMin = input.scheduleBaseWakeWindowMin;
      }
      if (input.scheduleWakeCurve !== undefined) child.scheduleWakeCurve = input.scheduleWakeCurve;
      if (input.scheduleMaxNapMin !== undefined) child.scheduleMaxNapMin = input.scheduleMaxNapMin;
      if (input.scheduleMaxFeedGapMin !== undefined) {
        child.scheduleMaxFeedGapMin = input.scheduleMaxFeedGapMin;
      }
      if (input.scheduleBedtimeFlexMin !== undefined) {
        child.scheduleBedtimeFlexMin = input.scheduleBedtimeFlexMin;
      }
      child.updatedAt = new Date().toISOString();
      return { ...child };
    },

    async listBottleTares(childId: string) {
      return store.tares.filter((t) => t.childId === childId).map((t) => ({ ...t }));
    },

    async replaceBottleTares(childId: string, input: ReplaceBottleTaresInput) {
      const ts = new Date().toISOString();
      store.tares = input.tares.map((t, i) => ({
        id: crypto.randomUUID(),
        childId,
        label: t.label,
        tareGrams: t.tareGrams,
        sortOrder: t.sortOrder ?? i + 1,
        updatedAt: ts,
      }));
      return store.tares.map((t) => ({ ...t }));
    },

    async listDismissedWarnings() {
      return Array.from(dismissed.values());
    },

    async dismissWarning(_childId: string, key: string) {
      dismissed.add(key);
    },

    async restoreWarning(_childId: string, key: string) {
      dismissed.delete(key);
    },

    async clearDismissedWarnings() {
      dismissed.clear();
    },
  };
}
