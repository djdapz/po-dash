import { z } from 'zod';
import { DateOnlySchema, IsoDateTimeSchema } from './common.js';

export const SleepKindSchema = z.enum(['nap', 'night', 'day_wake']);
export type SleepKind = z.infer<typeof SleepKindSchema>;

export const SleepLogSchema = z.object({
  id: z.string().uuid(),
  childId: z.string().uuid(),
  kind: SleepKindSchema,
  cycleDate: DateOnlySchema,
  startedAt: IsoDateTimeSchema,
  endedAt: IsoDateTimeSchema.nullable(),
  note: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
});
export type SleepLog = z.infer<typeof SleepLogSchema>;

export const CreateSleepInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    kind: SleepKindSchema,
    startedAt: IsoDateTimeSchema,
    endedAt: IsoDateTimeSchema.nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (v) => {
      if (!v.endedAt) return true;
      return Date.parse(v.endedAt) >= Date.parse(v.startedAt);
    },
    { message: 'endedAt must be greater than or equal to startedAt', path: ['endedAt'] }
  );
export type CreateSleepInput = z.infer<typeof CreateSleepInputSchema>;

export const UpdateSleepInputSchema = z
  .object({
    kind: SleepKindSchema.optional(),
    startedAt: IsoDateTimeSchema.optional(),
    endedAt: IsoDateTimeSchema.nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (v) => {
      if (!v.startedAt || !v.endedAt) return true;
      return Date.parse(v.endedAt) >= Date.parse(v.startedAt);
    },
    { message: 'endedAt must be greater than or equal to startedAt', path: ['endedAt'] }
  );
export type UpdateSleepInput = z.infer<typeof UpdateSleepInputSchema>;

export const SleepLogsResponseSchema = z.object({
  sleepLogs: z.array(SleepLogSchema),
});
export type SleepLogsResponse = z.infer<typeof SleepLogsResponseSchema>;
