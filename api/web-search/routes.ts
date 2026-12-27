// The web search an analyst makes by hand, to find a better source for an item (the terminal reader's source search):
//   GET /web-search?q=<words>      the top results of the web for those words: title, address, site and description
// Analysts only: every search is billed to the server's key (about half a cent).
import { Router } from 'express';
import { webSearchController } from './controller';
import type { WebSearchStore } from './store';

export function webSearchRouter(store: WebSearchStore): Router {
  const c = webSearchController(store);
  const router = Router();
  router.get('/', c.search);
  return router;
}
