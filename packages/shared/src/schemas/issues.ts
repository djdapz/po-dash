import { z } from 'zod';
import { IsoDateTimeSchema } from './common.js';

export const IssueCategorySchema = z.enum(['bug', 'ui', 'idea']);
export type IssueCategory = z.infer<typeof IssueCategorySchema>;

export const IssueStatusSchema = z.enum(['new', 'in_flight', 'pushed', 'verified']);
export type IssueStatus = z.infer<typeof IssueStatusSchema>;

export const IssuePrioritySchema = z.enum(['P0', 'P1', 'P2']);
export type IssuePriority = z.infer<typeof IssuePrioritySchema>;

export const ISSUE_PRIORITY_ORDER: Record<IssuePriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
};

export const ScreenshotDataUrlSchema = z
  .string()
  .max(500_000, 'Screenshot is too large (max ~350 KB after compression)')
  .regex(
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
    'Screenshot must be a PNG, JPEG, or WebP image'
  );

export const AppIssueSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
  details: z.string().nullable(),
  category: IssueCategorySchema,
  priority: IssuePrioritySchema,
  status: IssueStatusSchema,
  sortOrder: z.number().int(),
  pagePath: z.string().nullable(),
  userAgent: z.string().nullable(),
  screenshotDataUrl: ScreenshotDataUrlSchema.nullable().default(null),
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
  priority: IssuePrioritySchema.optional().default('P2'),
  pagePath: z.string().trim().max(500).nullable().optional(),
  userAgent: z.string().trim().max(500).nullable().optional(),
  screenshotDataUrl: ScreenshotDataUrlSchema.nullable().optional(),
});
export type CreateIssueInput = z.infer<typeof CreateIssueInputSchema>;

export const UpdateIssueInputSchema = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  details: z.string().trim().max(4000).nullable().optional(),
  category: IssueCategorySchema.optional(),
  priority: IssuePrioritySchema.optional(),
  status: IssueStatusSchema.optional(),
  screenshotDataUrl: ScreenshotDataUrlSchema.nullable().optional(),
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
