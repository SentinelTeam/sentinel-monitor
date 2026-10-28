// Changing the models of the analysis, from Settings → Analysis (administrators only: api/auth/access.ts). A change is a row in analysis_settings;
// the analysis processes read the table every minute (analyze/lib/overrides.ts).
//   PUT    /analysis-settings/models/:key   { model, hosts }  use this model for the setting (hosts: see SetModelBody in contract.ts)
//   DELETE /analysis-settings/models/:key                     back to what .env and analyze/config.ts say
//   GET    /models/hosts?model=...                            the hosts of a model, with a suggested pin (in app.ts)
// What it refuses: a setting that is not a model, a model that is not on the list of /models (it would fail every call), and a host the
// model does not have (a pin to it would fail every call too).
import express, { Router } from 'express';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '../store/db';
import { analysisSettings } from '../store/schema';
import type { Me } from './auth/access';
import { SetModelBody } from './contract';
import type { HostStore } from './model-hosts';
import type { ModelStore } from './models';

// The settings of config.ts's MODELS that run today. (attach and update belong to the stories design, which nothing runs.)
export const MODEL_KEYS = ['triage', 'review', 'report', 'askFilter', 'askSummary', 'places', 'original'] as const;
export type ModelKey = (typeof MODEL_KEYS)[number];
export const isModelKey = (k: string): k is ModelKey => (MODEL_KEYS as readonly string[]).includes(k);

export interface StoredModel {
  key: string;
  value: string;
  hosts: string[] | null;
  changedBy: string;
  changedAt: string; // ISO
}

export interface SettingsStore {
  all(): Promise<StoredModel[]>;
  set(key: ModelKey, model: string, hosts: string[] | null, by: string): Promise<void>;
  clear(key: ModelKey): Promise<void>;
}

export const dbSettings: SettingsStore = {
  async all() {
    const rows = await db.select().from(analysisSettings);
    return rows.map((r) => ({
      key: r.key,
      value: r.value,
      hosts: r.hosts,
      changedBy: r.changedBy,
      changedAt: r.changedAt.toISOString(),
    }));
  },
  async set(key, model, hosts, by) {
    const row = { key, value: model, hosts, changedBy: by, changedAt: new Date() };
    await db.insert(analysisSettings).values(row).onConflictDoUpdate({ target: analysisSettings.key, set: row });
  },
  async clear(key) {
    await db.delete(analysisSettings).where(eq(analysisSettings.key, key));
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noSettings: SettingsStore = { all: async () => [], set: async () => {}, clear: async () => {} };

export function modelSettingsRouter(store: SettingsStore, models: ModelStore, hostsOf: HostStore): Router {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));

  router.put('/models/:key', async (req, res) => {
    const key = req.params.key;
    if (!isModelKey(key)) return void res.status(404).json({ error: `no model setting "${key}"` });
    const body = SetModelBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    const { model, hosts } = body.data;
    if (!(await models()).some((m) => m.id === model))
      return void res.status(400).json({ error: `"${model}" is not on the list of models these calls can use` });
    if (hosts?.length) {
      const known = new Set((await hostsOf(model)).hosts.map((h) => h.name));
      const unknown = hosts.filter((h) => !known.has(h));
      if (unknown.length) return void res.status(400).json({ error: `${model} has no host ${unknown.join(', ')}` });
    }
    const me = res.locals.me as Me;
    await store.set(key, model, hosts, me.email);
    res.json({ key, model, hosts });
  });

  router.delete('/models/:key', async (req, res) => {
    const key = req.params.key;
    if (!isModelKey(key)) return void res.status(404).json({ error: `no model setting "${key}"` });
    await store.clear(key);
    res.json({ key });
  });

  return router;
}
