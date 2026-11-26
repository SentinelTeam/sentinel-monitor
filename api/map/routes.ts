// The Map: the countries the analysis found items about.
//   GET /map?days=7                 every country, with how severe it is (level.ts)
//   GET /map/:code?days=7&place=    the top items about one country (IRN) and the places they name; place=<kind>:<name> keeps the items
//                                   of that place
import { Router } from 'express';
import type { MapStore } from './store';
import { mapController } from './controller';

export function mapRouter(store: MapStore): Router {
  const c = mapController(store);
  const router = Router();
  router.get('/', c.countries);
  router.get('/:code', c.country);
  return router;
}
