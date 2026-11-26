// The Weekly: the weekly report, made from the daily ones.
//   GET /weekly-digests           the weekly reports, newest first (one per week)
//   GET /weekly-digests/:date     the week whose last daily report is that date; /weekly-digests/latest is the newest
// Both take ?topic=ai for the weekly about a topic; without it only the general weekly is returned, never a topic one.
import { Router } from 'express';
import type { WeeklyDigestStore } from './store';
import { weeklyDigestsController } from './controller';

export function weeklyDigestsRouter(store: WeeklyDigestStore): Router {
  const c = weeklyDigestsController(store);
  const router = Router();
  router.get('/', c.list);
  router.get('/:date', c.get);
  return router;
}
