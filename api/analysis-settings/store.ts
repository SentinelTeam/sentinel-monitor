// Where the models chosen on Settings → Analysis are kept: one row per setting in analysis_settings, which the analysis processes read
// every minute (analyze/lib/overrides.ts).
import { eq } from 'drizzle-orm';
import { db } from '../../store/db';
import { analysisSettings } from '../../store/schema';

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

// For a server without this store, and for tests that do not care.
export const noSettings: SettingsStore = { all: async () => [], set: async () => {}, clear: async () => {} };
