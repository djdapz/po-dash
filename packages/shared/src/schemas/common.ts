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
