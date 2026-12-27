// What the readers do with a point or a storyline: marking it, copying it, downloading it, drawing its image. The pages and the
// terminal reader report each one here, and it is kept with who did it (the table reader_actions).
//   POST /reader-actions     { client, actions: [...] }: one row per action, for the person asking (anyone signed in)

import express, { Router } from 'express';
import { readerActionsController } from './controller';
import type { ReaderActionsStore } from './store';

export function readerActionsRouter(store: ReaderActionsStore): Router {
  const c = readerActionsController(store);
  const router = Router();

  router.post('/', express.json({ limit: '200kb' }), c.record);

  return router;
}
