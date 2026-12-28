import crypto from 'node:crypto';
import {
  computeCycleDate,
  type AppIssue,
  type BottleTare,
  type ChildProfile,
  type CreateFeedInput,
  type CreateIssueInput,
  type CreateWeightInput,
  type FeedRecord,
  type IssueStatus,
  type ReplaceBottleTaresInput,
  type UpdateFeedInput,
  type UpdateIssueInput,
  type UpdateSettingsInput,
  type UpdateWeightInput,
  type WeightLog,
} from '@po/shared';
import { HttpError, type PoRepository } from '../src/repositories/poRepository.js';

export function createInMemoryRepository(): PoRepository {
  const now = '2026-12-19T12:00:00.000Z';
  const child: ChildProfile = {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'siena',
    name: 'Siena',
    dob: '2026-10-01',
    timezone: 'America/Chicago',
    dayStartHour: 7,
    nicuDailyGoalMl: 800,
    overnightFeedsPlanned: 2,
    defaultBottleMl: 100,
    defaultLeftoverAction: 'discarded',
    defaultFortificationKcal: 20,
    defaultBottleType: 'Wide',
    defaultNippleType: 'P',
    createdAt: now,
    updatedAt: now,
  };

  const feeds = new Map<string, FeedRecord>();
  const weights = new Map<string, WeightLog>([
    [
      '22222222-2222-4222-8222-222222222222',
      {
        id: '22222222-2222-4222-8222-222222222222',
        childId: child.id,
        measuredAt: now,
        weightGrams: 4624,
        source: 'home_scale',
        note: 'Initial baseline',
        createdAt: now,
        deletedAt: null,
        createdBy: null,
      },
    ],
  ]);
  let tares: BottleTare[] = [
    {
      id: '33333333-3333-4333-8333-333333333331',
      childId: child.id,
      label: 'Glass',
      tareGrams: 160,
      sortOrder: 1,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333332',
      childId: child.id,
      label: 'Plastic',
      tareGrams: 54.54,
      sortOrder: 2,
      updatedAt: now,
    },
  ];
  const dismissed = new Set<string>();
  const issues = new Map<string, AppIssue>();

  return {
    async ping() {},

    async getChildBySlug(slug: string) {
      return slug === child.slug ? { ...child } : null;
    },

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
        measuredAt: input.measuredAt ? new Date(input.measuredAt).toISOString() : new Date().toISOString(),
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
      child.updatedAt = new Date().toISOString();
      return { ...child };
    },

    async listBottleTares(childId: string) {
      return tares.filter((t) => t.childId === childId).map((t) => ({ ...t }));
    },

    async replaceBottleTares(childId: string, input: ReplaceBottleTaresInput) {
      const ts = new Date().toISOString();
      tares = input.tares.map((t, i) => ({
        id: crypto.randomUUID(),
        childId,
        label: t.label,
        tareGrams: t.tareGrams,
        sortOrder: t.sortOrder ?? i + 1,
        updatedAt: ts,
      }));
      return tares.map((t) => ({ ...t }));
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

    async listIssues(status?: IssueStatus) {
      return Array.from(issues.values())
        .filter((item) => item.deletedAt === null && (!status || item.status === status))
        .sort((a, b) => {
          const rankDiff = (a.status === 'verified' ? 1 : 0) - (b.status === 'verified' ? 1 : 0);
          if (rankDiff !== 0) return rankDiff;
          if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
          const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
          if (timeDiff !== 0) return timeDiff;
          return a.id.localeCompare(b.id);
        })
        .map((item) => ({ ...item }));
    },

    async createIssue(input: CreateIssueInput) {
      if (input.id && issues.has(input.id)) {
        return { ...issues.get(input.id)! };
      }
      const ts = new Date().toISOString();
      const maxOrder = Array.from(issues.values())
        .filter((item) => item.deletedAt === null)
        .reduce((max, item) => Math.max(max, item.sortOrder), 0);
      const record: AppIssue = {
        id: input.id ?? crypto.randomUUID(),
        title: input.title,
        details: input.details?.trim() ? input.details.trim() : null,
        category: input.category ?? 'bug',
        status: 'new',
        sortOrder: maxOrder + 10,
        pagePath: input.pagePath?.trim() ? input.pagePath.trim() : null,
        userAgent: input.userAgent?.trim() ? input.userAgent.trim() : null,
        createdAt: ts,
        updatedAt: ts,
        resolvedAt: null,
        deletedAt: null,
      };
      issues.set(record.id, record);
      return { ...record };
    },

    async reorderIssues(issueIds: string[]) {
      const ts = new Date().toISOString();
      for (let i = 0; i < issueIds.length; i++) {
        const existing = issues.get(issueIds[i]);
        if (existing && existing.deletedAt === null) {
          existing.sortOrder = (i + 1) * 10;
          existing.updatedAt = ts;
        }
      }
      return Array.from(issues.values())
        .filter((item) => item.deletedAt === null)
        .sort((a, b) => {
          const rankDiff = (a.status === 'verified' ? 1 : 0) - (b.status === 'verified' ? 1 : 0);
          if (rankDiff !== 0) return rankDiff;
          if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
          const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
          if (timeDiff !== 0) return timeDiff;
          return a.id.localeCompare(b.id);
        })
        .map((item) => ({ ...item }));
    },

    async updateIssue(issueId: string, input: UpdateIssueInput) {
      const existing = issues.get(issueId);
      if (!existing || existing.deletedAt !== null) return null;
      const nextStatus = input.status ?? existing.status;
      const ts = new Date().toISOString();
      const updated: AppIssue = {
        ...existing,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.details !== undefined
          ? { details: input.details?.trim() ? input.details.trim() : null }
          : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        status: nextStatus,
        resolvedAt:
          input.status === 'verified'
            ? (existing.resolvedAt ?? ts)
            : input.status !== undefined
              ? null
              : existing.resolvedAt,
        updatedAt: ts,
      };
      issues.set(issueId, updated);
      return { ...updated };
    },

    async softDeleteIssue(issueId: string) {
      const existing = issues.get(issueId);
      if (!existing) return null;
      existing.deletedAt = existing.deletedAt ?? new Date().toISOString();
      return { ...existing };
    },
  };
}
