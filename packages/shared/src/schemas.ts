import { z } from 'zod';

export const DateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date string');

export const IsoDateTimeSchema = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Expected valid ISO datetime string');

export const LeftoverActionSchema = z.enum(['tubed', 'discarded', 'carry_over']);
export type LeftoverAction = z.infer<typeof LeftoverActionSchema>;

export const StickyLeftoverActionSchema = z.enum(['tubed', 'discarded']);
export type StickyLeftoverAction = z.infer<typeof StickyLeftoverActionSchema>;

export const ChildProfileSchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  name: z.string().min(1),
  dob: DateOnlySchema,
  timezone: z.string().min(1),
  dayStartHour: z.number().int().min(0).max(23),
  nicuDailyGoalMl: z.number().positive(),
  overnightFeedsPlanned: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  defaultBottleMl: z.number().min(0),
  defaultLeftoverAction: StickyLeftoverActionSchema,
  defaultFortificationKcal: z.number().int().min(15).max(35).nullable(),
  defaultBottleType: z.string().nullable(),
  defaultNippleType: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type ChildProfile = z.infer<typeof ChildProfileSchema>;

export const UpdateSettingsSchema = z.object({
  nicuDailyGoalMl: z.number().positive().max(5000).optional(),
  overnightFeedsPlanned: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  defaultBottleMl: z.number().min(0).max(1000).optional(),
  defaultLeftoverAction: StickyLeftoverActionSchema.optional(),
  defaultFortificationKcal: z.number().int().min(15).max(35).nullable().optional(),
  defaultBottleType: z.string().trim().min(1).max(64).nullable().optional(),
  defaultNippleType: z.string().trim().min(1).max(64).nullable().optional(),
});
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>;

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

export const WeightLogSchema = z.object({
  id: z.string().uuid(),
  childId: z.string().uuid(),
  measuredAt: IsoDateTimeSchema,
  weightGrams: z.number().int().min(500).max(30000),
  source: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
  createdBy: z.string().nullable(),
});
export type WeightLog = z.infer<typeof WeightLogSchema>;

export const CreateWeightInputSchema = z.object({
  id: z.string().uuid().optional(),
  measuredAt: IsoDateTimeSchema.optional(),
  weightGrams: z.number().int().min(500).max(30000),
  source: z.string().trim().min(1).max(64).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type CreateWeightInput = z.infer<typeof CreateWeightInputSchema>;

export const UpdateWeightInputSchema = z.object({
  measuredAt: IsoDateTimeSchema.optional(),
  weightGrams: z.number().int().min(500).max(30000).optional(),
  source: z.string().trim().min(1).max(64).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type UpdateWeightInput = z.infer<typeof UpdateWeightInputSchema>;

export const BottleTareSchema = z.object({
  id: z.string().uuid(),
  childId: z.string().uuid(),
  label: z.string().min(1).max(64),
  tareGrams: z.number().positive(),
  sortOrder: z.number().int(),
  updatedAt: IsoDateTimeSchema,
});
export type BottleTare = z.infer<typeof BottleTareSchema>;

export const ReplaceBottleTaresInputSchema = z.object({
  tares: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(64),
        tareGrams: z.number().positive().max(2000),
        sortOrder: z.number().int().min(0).max(1000).optional(),
      })
    )
    .max(20)
    .refine(
      (items) => {
        const seen = new Set(items.map((i) => i.label.toLowerCase()));
        return seen.size === items.length;
      },
      { message: 'Bottle tare labels must be unique (case-insensitive)' }
    ),
});
export type ReplaceBottleTaresInput = z.infer<typeof ReplaceBottleTaresInputSchema>;

export const BootstrapResponseSchema = z.object({
  child: ChildProfileSchema,
  latestWeight: WeightLogSchema.nullable(),
  weights: z.array(WeightLogSchema),
  bottleTares: z.array(BottleTareSchema),
  dismissedWarnings: z.array(z.string()),
});
export type BootstrapResponse = z.infer<typeof BootstrapResponseSchema>;

export const IssueCategorySchema = z.enum(['bug', 'ui', 'idea']);
export type IssueCategory = z.infer<typeof IssueCategorySchema>;

export const IssueStatusSchema = z.enum(['new', 'in_flight', 'pushed', 'verified']);
export type IssueStatus = z.infer<typeof IssueStatusSchema>;

export const AppIssueSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
  details: z.string().nullable(),
  category: IssueCategorySchema,
  status: IssueStatusSchema,
  sortOrder: z.number().int(),
  pagePath: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  resolvedAt: IsoDateTimeSchema.nullable(),
  deletedAt: IsoDateTimeSchema.nullable(),
});
export type AppIssue = z.infer<typeof AppIssueSchema>;

export const CreateIssueInputSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1, 'Please describe the issue').max(240),
  details: z.string().trim().max(4000).nullable().optional(),
  category: IssueCategorySchema.optional().default('bug'),
  pagePath: z.string().trim().max(500).nullable().optional(),
  userAgent: z.string().trim().max(500).nullable().optional(),
});
export type CreateIssueInput = z.infer<typeof CreateIssueInputSchema>;

export const UpdateIssueInputSchema = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  details: z.string().trim().max(4000).nullable().optional(),
  category: IssueCategorySchema.optional(),
  status: IssueStatusSchema.optional(),
});
export type UpdateIssueInput = z.infer<typeof UpdateIssueInputSchema>;

export const ReorderIssuesInputSchema = z.object({
  issueIds: z
    .array(z.string().uuid())
    .min(1, 'Provide at least one issue ID')
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'Issue IDs must be unique',
    }),
});
export type ReorderIssuesInput = z.infer<typeof ReorderIssuesInputSchema>;
