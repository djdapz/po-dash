import { Hono } from 'hono';
import {
  CreateIssueInputSchema,
  IssuePrioritySchema,
  IssueStatusSchema,
  ReorderIssuesInputSchema,
  UpdateIssueInputSchema,
} from '@po/shared';
import { HttpError } from '../repositories/index.js';
import { assertUuid, type RouteContext } from './context.js';

export function createIssuesRoutes({ repo }: RouteContext): Hono {
  const router = new Hono();

  router.get('/issues', async (c) => {
    const rawStatus = c.req.query('status');
    const rawPriority = c.req.query('priority');
    const status = rawStatus ? IssueStatusSchema.parse(rawStatus) : undefined;
    const priority = rawPriority
      ? IssuePrioritySchema.parse(rawPriority.trim().toUpperCase())
      : undefined;
    const issues = await repo.listIssues(status, priority);
    return c.json({ issues });
  });

  router.post('/issues', async (c) => {
    const body = await c.req.json();
    const input = CreateIssueInputSchema.parse(body);
    const issue = await repo.createIssue(input);
    return c.json({ issue }, 201);
  });

  router.put('/issues/reorder', async (c) => {
    const body = await c.req.json();
    const input = ReorderIssuesInputSchema.parse(body);
    const issues = await repo.reorderIssues(input.issueIds);
    return c.json({ issues });
  });

  router.patch('/issues/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'issue');
    const body = await c.req.json();
    const input = UpdateIssueInputSchema.parse(body);
    const issue = await repo.updateIssue(id, input);
    if (!issue) {
      throw new HttpError(404, 'Issue not found');
    }
    return c.json({ issue });
  });

  router.delete('/issues/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'issue');
    const issue = await repo.softDeleteIssue(id);
    if (!issue) {
      throw new HttpError(404, 'Issue not found');
    }
    return c.json({ issue });
  });

  return router;
}
