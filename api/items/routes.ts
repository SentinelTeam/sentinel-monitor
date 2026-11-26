// Browse: the items we store, of every source, newest first.
//   GET /items?kind=&source=&q=&list=&since=&before=&limit=     (see ItemsQuery in controller.ts)
import { Router } from 'express';
import type { ItemStore } from './store';
import { itemsController } from './controller';

export function itemsRouter(store: ItemStore): Router {
  const c = itemsController(store);
  const router = Router();
  router.get('/', c.list);
  return router;
}
