// Event lookups: an analyst describes an event and gets what the kept items say about it (analyze/steps/lookup.ts does the work).
//   POST   /lookups        { description, days? }   queue a lookup; the worker takes it within seconds
//   GET    /lookups        the lookups made, newest first
//   GET    /lookups/:id    one lookup: its status, and the answer and the items found when done
//   DELETE /lookups/:id    cancel it
// Who may do this is decided before a request gets here (api/auth/access.ts): analysts and administrators.
import express, { Router } from 'express';
import { badRequest as bad } from '../lib/http';
import type { LookupStore } from './store';
import { lookupsController } from './controller';

export function lookupsRouter(store: LookupStore): Router {
  const c = lookupsController(store);
  const router = Router();
  router.use(express.json({ limit: '16kb' }));
  router.get('/', c.list);
  router.get('/:id', c.get);
  router.post('/', c.create);
  router.delete('/:id', c.cancel);
  // A body that is not JSON: say so, instead of the default HTML page.
  router.use(((err, _req, res, next) => {
    if (err && typeof err === 'object' && 'type' in err && String(err.type).startsWith('entity.'))
      return bad(res, 'the body must be JSON, up to 16 KB');
    next(err);
  }) as express.ErrorRequestHandler);
  return router;
}
