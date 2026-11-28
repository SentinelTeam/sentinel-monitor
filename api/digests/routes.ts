// The Digest: the daily report of items.
//   GET /digests           the reports, newest first (one per date)
//   GET /digests/:date     one report (YYYY-MM-DD); /digests/latest is the newest
//   GET /digests/:date/kept   the items kept that day that are not in that report
import { Router } from 'express';
import type { DigestStore } from './store';
import { digestsController } from './controller';

export function digestsRouter(store: DigestStore): Router {
  const c = digestsController(store);
  const router = Router();
  router.get('/', c.list);
  router.get('/:date', c.get);
  router.get('/:date/kept', c.kept);
  return router;
}
