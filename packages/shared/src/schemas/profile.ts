import { z } from 'zod';
import { DateOnlySchema, IsoDateTimeSchema, StickyLeftoverActionSchema } from './common.js';

export const ScheduleWakeCurveSchema = z.enum(['progressive', 'flat']);
export type ScheduleWakeCurve = z.infer<typeof ScheduleWakeCurveSchema>;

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
  scheduleWakeMin: z.number().int().min(240).max(720).optional(),
  scheduleLastFeedMin: z.number().int().min(960).max(1380).optional(),
  scheduleAsleepMin: z.number().int().min(1020).max(1435).optional(),
  scheduleNightFeed1Min: z.number().int().min(0).max(1439).optional(),
  scheduleNightFeed2Min: z.number().int().min(0).max(1439).optional(),
  scheduleBaseWakeWindowMin: z.number().int().min(45).max(240).optional(),
  scheduleWakeCurve: ScheduleWakeCurveSchema.optional(),
  scheduleMaxNapMin: z.number().int().min(45).max(240).optional(),
  scheduleMaxFeedGapMin: z.number().int().min(120).max(270).optional(),
  scheduleBedtimeFlexMin: z.number().int().min(0).max(90).optional(),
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
  scheduleWakeMin: z.number().int().min(240).max(720).optional(),
  scheduleLastFeedMin: z.number().int().min(960).max(1380).optional(),
  scheduleAsleepMin: z.number().int().min(1020).max(1435).optional(),
  scheduleNightFeed1Min: z.number().int().min(0).max(1439).optional(),
  scheduleNightFeed2Min: z.number().int().min(0).max(1439).optional(),
  scheduleBaseWakeWindowMin: z.number().int().min(45).max(240).optional(),
  scheduleWakeCurve: ScheduleWakeCurveSchema.optional(),
  scheduleMaxNapMin: z.number().int().min(45).max(240).optional(),
  scheduleMaxFeedGapMin: z.number().int().min(120).max(270).optional(),
  scheduleBedtimeFlexMin: z.number().int().min(0).max(90).optional(),
});
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>;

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
