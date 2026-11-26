// Countries: what people in a country talk about that the daily report does not have yet, grouped by country.
//   GET /country-leads?date=2026-10-24     date: the day of the leads (default: the latest)
import { Router } from 'express';
import type { CountryLeadsStore } from './store';
import { countryLeadsController } from './controller';

export function countryLeadsRouter(store: CountryLeadsStore): Router {
  const c = countryLeadsController(store);
  const router = Router();
  router.get('/', c.day);
  return router;
}
