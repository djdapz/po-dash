import { z } from 'zod';
import { DateOnlySchema, IsoDateTimeSchema, LeftoverActionSchema } from './common.js';

export const FeedRecordSchema = z.object({
  id: z.string().uuid(),
  childId: z.string().uuid(),
  startedAt: IsoDateTimeSchema,
  startedAtInferred: z.boolean(),
  cycleDate: DateOnlySchema,
  legacySlotCode: z.number().int().min(1).max(8).nullable(),
  bottleMl: z.number().min(0),
  notFinishedMl: z.number().min(0),
  leftoverAction: LeftoverActionSchema.nullable(),
  emesisMl: z.number().min(0),
  parentFeedId: z.string().uuid().nullable(),
  usedCarryover: z.boolean().nullable(),
  carryoverUsedMl: z.number().min(0),
  carryoverExpiredOverride: z.boolean(),
  fortificationKcal: z.number().int().min(15).max(35).nullable(),
  bottleType: z.string().nullable(),
  nippleType: z.string().nullable(),
  additions: z.array(z.string()),
  note: z.string().nullable(),
  loggedAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
  legacySheetRow: z.number().int().positive().nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
});
export type FeedRecord = z.infer<typeof FeedRecordSchema>;

export const CreateFeedInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    startedAt: IsoDateTimeSchema.optional(),
    startedAtInferred: z.boolean().optional().default(false),
    cycleDate: DateOnlySchema.optional(),
    legacySlotCode: z.number().int().min(1).max(8).nullable().optional(),
    bottleMl: z.number().min(0).max(1000),
    notFinishedMl: z.number().min(0).max(1000).optional().default(0),
    leftoverAction: LeftoverActionSchema.nullable().optional(),
    emesisMl: z.number().min(0).max(1000).optional().default(0),
    parentFeedId: z.string().uuid().nullable().optional(),
    usedCarryover: z.boolean().nullable().optional(),
    carryoverUsedMl: z.number().min(0).max(1000).optional().default(0),
    carryoverExpiredOverride: z.boolean().optional().default(false),
    fortificationKcal: z.number().int().min(15).max(35).nullable().optional(),
    bottleType: z.string().trim().min(1).max(64).nullable().optional(),
    nippleType: z.string().trim().min(1).max(64).nullable().optional(),
    additions: z.array(z.string().trim().min(1).max(64)).max(20).optional().default([]),
    note: z.string().max(2000).nullable().optional(),
    updateDefaults: z.boolean().optional().default(true),
  })
  .refine((v) => v.carryoverUsedMl <= v.bottleMl + 0.001, {
    message: 'carryoverUsedMl cannot exceed bottleMl',
    path: ['carryoverUsedMl'],
  })
  .refine((v) => !v.id || !v.parentFeedId || v.id !== v.parentFeedId, {
    message: 'parentFeedId cannot reference itself',
    path: ['parentFeedId'],
  });
export type CreateFeedInput = z.infer<typeof CreateFeedInputSchema>;

export const UpdateFeedInputSchema = z
  .object({
    startedAt: IsoDateTimeSchema.optional(),
    startedAtInferred: z.boolean().optional(),
    cycleDate: DateOnlySchema.optional(),
    legacySlotCode: z.number().int().min(1).max(8).nullable().optional(),
    bottleMl: z.number().min(0).max(1000).optional(),
    notFinishedMl: z.number().min(0).max(1000).optional(),
    leftoverAction: LeftoverActionSchema.nullable().optional(),
    emesisMl: z.number().min(0).max(1000).optional(),
    parentFeedId: z.string().uuid().nullable().optional(),
    usedCarryover: z.boolean().nullable().optional(),
    carryoverUsedMl: z.number().min(0).max(1000).optional(),
    carryoverExpiredOverride: z.boolean().optional(),
    fortificationKcal: z.number().int().min(15).max(35).nullable().optional(),
    bottleType: z.string().trim().min(1).max(64).nullable().optional(),
    nippleType: z.string().trim().min(1).max(64).nullable().optional(),
    additions: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
    note: z.string().max(2000).nullable().optional(),
  })
  .refine(
    (v) =>
      v.bottleMl === undefined ||
      v.carryoverUsedMl === undefined ||
      v.carryoverUsedMl <= v.bottleMl + 0.001,
    {
      message: 'carryoverUsedMl cannot exceed bottleMl',
      path: ['carryoverUsedMl'],
    }
  );
export type UpdateFeedInput = z.infer<typeof UpdateFeedInputSchema>;
