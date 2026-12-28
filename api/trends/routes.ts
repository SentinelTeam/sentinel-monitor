// The Trends: how many kept items each topic had, week by week.
//   GET /trends?weeks=12    the last weeks that are over (at most 26), every topic, counted at each importance threshold
import { Router } from 'express';
import type { TrendsStore } from './store';
import { trendsController } from './controller';

export function trendsRouter(store: TrendsStore, now?: () => Date): Router {
  const c = trendsController(store, now);
  const router = Router();
  router.get('/', c.trends);
  return router;
}
