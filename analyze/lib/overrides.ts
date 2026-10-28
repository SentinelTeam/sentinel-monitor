// The settings a person changed on Settings → Analysis (the analysis_settings table), applied to this process: MODELS (analyze/config.ts) gets the
// stored model, and the stored hosts become the pin of that model (analyze/lib/routing.ts). Every process that calls a model reads the table at
// start and then every minute, so a change takes effect in about a minute, with no restart. A setting with no row goes back to what .env and
// config.ts say (the snapshot taken here, when this file is first loaded, before anything is applied).
import { client as sql } from '../../store/db';
import { MODELS } from '../config';
import { setStoredRoutes } from './routing';

type Key = keyof typeof MODELS;
export interface StoredSetting {
  key: string;
  value: string;
  hosts: string[] | null;
}

const BASE: Record<Key, string> = { ...MODELS };
const isKey = (k: string): k is Key => k in BASE;

export function applyOverrides(rows: StoredSetting[]): void {
  const stored = new Map(rows.map((r) => [r.key, r]));
  for (const key of Object.keys(BASE) as Key[]) MODELS[key] = stored.get(key)?.value ?? BASE[key];
  const routes: Record<string, string[]> = {};
  for (const r of rows) if (isKey(r.key) && r.hosts) routes[r.value] = r.hosts;
  setStoredRoutes(routes);
}

export async function refreshOverrides(): Promise<void> {
  applyOverrides(await sql<StoredSetting[]>`SELECT key, value, hosts FROM analysis_settings`);
}

// Reads now, and again every `everyMs`. A failed read is logged and the last settings stay: a database hiccup must not change a model.
// Returns what stops the loop.
export async function startOverrides(everyMs = 60_000): Promise<() => void> {
  const read = () =>
    refreshOverrides().catch((e) => console.error(`${new Date().toISOString()} [settings] could not read: ${e}`));
  await read();
  const timer = setInterval(read, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
