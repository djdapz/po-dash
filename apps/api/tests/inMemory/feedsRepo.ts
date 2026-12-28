import crypto from 'node:crypto';
import {
  computeCycleDate,
  type ChildProfile,
  type CreateFeedInput,
  type FeedRecord,
  type UpdateFeedInput,
} from '@po/shared';
import { HttpError, type FeedsRepository } from '../../src/repositories/types.js';
import type { InMemoryStore } from './state.js';

export function createInMemoryFeedsRepository(store: InMemoryStore): FeedsRepository {
  const { child, feeds } = store;

  return {
    async listFeeds(childId: string) {
      return Array.from(feeds.values()).filter((f) => f.childId === childId && f.deletedAt === null);
    },

    async getFeedById(childId: string, feedId: string) {
      const f = feeds.get(feedId);
      return f && f.childId === childId ? { ...f } : null;
    },

    async createFeed(profile: ChildProfile, input: CreateFeedInput) {
      if (input.id && feeds.has(input.id)) {
        const existing = feeds.get(input.id)!;
        if (existing.childId !== profile.id) {
          throw new HttpError(409, 'Feed ID belongs to another child profile');
        }
        return { feed: { ...existing }, created: false };
      }

      const id = input.id ?? crypto.randomUUID();
      const startedAt = input.startedAt ? new Date(input.startedAt) : new Date();
      const cycleDate =
        input.cycleDate ?? computeCycleDate(startedAt, profile.timezone, profile.dayStartHour);
      const ts = new Date().toISOString();

      const record: FeedRecord = {
        id,
        childId: profile.id,
        startedAt: startedAt.toISOString(),
        startedAtInferred: input.startedAtInferred ?? false,
        cycleDate,
        legacySlotCode: input.legacySlotCode ?? null,
        bottleMl: input.bottleMl,
        notFinishedMl: input.notFinishedMl ?? 0,
        leftoverAction:
          input.leftoverAction === undefined ? child.defaultLeftoverAction : input.leftoverAction,
        emesisMl: input.emesisMl ?? 0,
        parentFeedId: input.parentFeedId ?? null,
        usedCarryover: input.usedCarryover ?? null,
        carryoverUsedMl: input.carryoverUsedMl ?? 0,
        carryoverExpiredOverride: input.carryoverExpiredOverride ?? false,
        fortificationKcal:
          input.fortificationKcal === undefined
            ? child.defaultFortificationKcal
            : input.fortificationKcal,
        bottleType: input.bottleType === undefined ? child.defaultBottleType : input.bottleType,
        nippleType: input.nippleType === undefined ? child.defaultNippleType : input.nippleType,
        additions: input.additions ?? [],
        note: input.note ?? null,
        loggedAt: ts,
        updatedAt: ts,
        deletedAt: null,
        legacySheetRow: null,
        createdBy: null,
        updatedBy: null,
      };
      feeds.set(id, record);

      if (input.updateDefaults !== false) {
        if (input.usedCarryover !== true && input.bottleMl > 0) {
          child.defaultBottleMl = input.bottleMl;
        }
        if (input.leftoverAction === 'tubed' || input.leftoverAction === 'discarded') {
          child.defaultLeftoverAction = input.leftoverAction;
        }
        if (input.fortificationKcal !== undefined) {
          child.defaultFortificationKcal = input.fortificationKcal;
        }
        if (input.bottleType !== undefined) child.defaultBottleType = input.bottleType;
        if (input.nippleType !== undefined) child.defaultNippleType = input.nippleType;
        child.updatedAt = ts;
      }

      return { feed: { ...record }, created: true };
    },

    async updateFeed(profile: ChildProfile, feedId: string, input: UpdateFeedInput) {
      const existing = feeds.get(feedId);
      if (!existing || existing.childId !== profile.id || existing.deletedAt !== null) {
        return null;
      }
      const nextStartedAt = input.startedAt ? new Date(input.startedAt) : null;
      const updated: FeedRecord = {
        ...existing,
        ...(nextStartedAt ? { startedAt: nextStartedAt.toISOString() } : {}),
        ...(nextStartedAt && input.cycleDate === undefined
          ? { cycleDate: computeCycleDate(nextStartedAt, profile.timezone, profile.dayStartHour) }
          : {}),
        ...(input.startedAtInferred !== undefined
          ? { startedAtInferred: input.startedAtInferred }
          : {}),
        ...(input.cycleDate !== undefined ? { cycleDate: input.cycleDate } : {}),
        ...(input.legacySlotCode !== undefined ? { legacySlotCode: input.legacySlotCode } : {}),
        ...(input.bottleMl !== undefined ? { bottleMl: input.bottleMl } : {}),
        ...(input.notFinishedMl !== undefined ? { notFinishedMl: input.notFinishedMl } : {}),
        ...(input.leftoverAction !== undefined ? { leftoverAction: input.leftoverAction } : {}),
        ...(input.emesisMl !== undefined ? { emesisMl: input.emesisMl } : {}),
        ...(input.parentFeedId !== undefined ? { parentFeedId: input.parentFeedId } : {}),
        ...(input.usedCarryover !== undefined ? { usedCarryover: input.usedCarryover } : {}),
        ...(input.carryoverUsedMl !== undefined ? { carryoverUsedMl: input.carryoverUsedMl } : {}),
        ...(input.carryoverExpiredOverride !== undefined
          ? { carryoverExpiredOverride: input.carryoverExpiredOverride }
          : {}),
        ...(input.fortificationKcal !== undefined
          ? { fortificationKcal: input.fortificationKcal }
          : {}),
        ...(input.bottleType !== undefined ? { bottleType: input.bottleType } : {}),
        ...(input.nippleType !== undefined ? { nippleType: input.nippleType } : {}),
        ...(input.additions !== undefined ? { additions: input.additions } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        updatedAt: new Date().toISOString(),
      };
      feeds.set(feedId, updated);
      return { ...updated };
    },

    async softDeleteFeed(childId: string, feedId: string) {
      const existing = feeds.get(feedId);
      if (!existing || existing.childId !== childId) return null;
      existing.deletedAt = existing.deletedAt ?? new Date().toISOString();
      return { ...existing };
    },

    async restoreFeed(childId: string, feedId: string) {
      const existing = feeds.get(feedId);
      if (!existing || existing.childId !== childId) return null;
      existing.deletedAt = null;
      return { ...existing };
    },
  };
}
