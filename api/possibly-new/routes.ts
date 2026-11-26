// Possibly new: the items that nothing earlier resembles. Two addresses, one store:
//   GET /possibly-new?days=7&kind=&source=&limit=      the kept items, each with its closest earlier item
//   GET /possibly-new-chan?days=7&board=&limit=        the first posts of 4chan threads, no model having judged them: the text is 4chan's own
import { Router } from 'express';
import { type NoveltyStore } from './store';
import { possiblyNewController, chanNewController } from './controller';

export function possiblyNewRouter(store: NoveltyStore): Router {
  const c = possiblyNewController(store);
  const router = Router();
  router.get('/', c.list);
  return router;
}

export function chanNewRouter(store: NoveltyStore): Router {
  const c = chanNewController(store);
  const router = Router();
  router.get('/', c.list);
  return router;
}
