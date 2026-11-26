// The models a setting of the analysis could use, for the pickers of Settings → Analysis.
//   GET /models                     OpenRouter's list, filtered to what our calls can use
//   GET /models/hosts?model=...     the hosts of one model, with a suggested pin
import { Router } from 'express';
import type { HostStore } from './hosts';
import type { ModelStore } from './store';
import { modelsController } from './controller';

export function modelsRouter(models: ModelStore, hostsOf: HostStore): Router {
  const c = modelsController(models, hostsOf);
  const router = Router();
  router.get('/hosts', c.hosts);
  router.get('/', c.list);
  return router;
}
