// The Weekly: the weekly report, made from the daily ones.
//   GET /weekly-digests           the weekly reports, newest first (one per week)
//   GET /weekly-digests/:date     the week whose last daily report is that date; /weekly-digests/latest is the newest
//   GET /weekly-digests/:date/items?source=   the items of one source in that week (a feed, or X, Reddit, 4chan)
// All take ?topic=ai for the weekly about a topic; without it only the general weekly is returned, never a topic one.
// The week itself takes ?clusters=1: its storylines also come grouped into blocks of similar ones, desk by desk (clusters.ts).
import { Router } from 'express';
import type { WeeklyDigestStore } from './store';
import { weeklyDigestsController } from './controller';

export function weeklyDigestsRouter(store: WeeklyDigestStore): Router {
  const c = weeklyDigestsController(store);
  const router = Router();
  router.get('/', c.list);
  router.get('/:date', c.get);
  router.get('/:date/items', c.items);
  return router;
}
