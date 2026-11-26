// Settings → Analysis: what the analysis runs with, what it costs, and changing its models (administrators only: api/auth/access.ts).
//   GET    /analysis-settings                 what the analysis runs with now, and the cost of each stage
//   GET    /analysis-settings/usage           what each kind of item costs and yields
//   PUT    /analysis-settings/models/:key     { model, hosts }  use this model for the setting (hosts: see SetModelBody in schemas.ts)
//   DELETE /analysis-settings/models/:key     back to what .env and analyze/config.ts say
// What a change refuses: a setting that is not a model, a model that is not on the list of /models (it would fail every call), and a host the
// model does not have (a pin to it would fail every call too).
import express, { Router } from 'express';
import type { HostStore } from '../models/hosts';
import type { ModelStore } from '../models/store';
import { type SpendStore } from './settings';
import { type SettingsStore } from './store';
import { type UsageStore } from './usage';
import { analysisSettingsController } from './controller';

export function analysisSettingsRouter(
  store: SettingsStore,
  spend: SpendStore,
  usage: UsageStore,
  models: ModelStore,
  hostsOf: HostStore,
): Router {
  const c = analysisSettingsController(store, spend, usage, models, hostsOf);
  const router = Router();
  router.use(express.json({ limit: '16kb' }));
  router.get('/', c.get);
  router.get('/usage', c.usage);
  router.put('/models/:key', c.setModel);
  router.delete('/models/:key', c.clearModel);
  return router;
}
