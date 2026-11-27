// Where the quick lookups are kept: the lookups table. This file queues, lists and cancels them; the worker that answers them is
// analyze/steps/lookup.ts.
import { client as sql } from '../../store/db';
import { Lookup, type LookupSummary } from './schemas';

export interface LookupStore {
  create(description: string, days: number): Promise<{ id: number }>;
  list(limit: number): Promise<LookupSummary[]>;
  get(id: number): Promise<Lookup | null>;
  // 'finished' = it was already done, failed or cancelled.
  cancel(id: number): Promise<'cancelled' | 'unknown' | 'finished'>;
}

interface Row {
  id: number;
  created_at: string;
  description: string;
  days: number;
  status: LookupSummary['status'];
  found: number;
  cost_usd: string;
  error: string | null;
  result?: Lookup['result'];
}

const COLUMNS = sql`id::int, created_at::text, description, days::int, status, found, cost_usd::text, error`;

const toSummary = (r: Row): LookupSummary => ({
  id: r.id,
  createdAt: new Date(r.created_at).toISOString(),
  description: r.description,
  days: r.days,
  status: r.status,
  found: r.found,
  costUsd: Number(r.cost_usd),
  error: r.error,
});

export const dbLookups: LookupStore = {
  async create(description, days) {
    const [row] = await sql<
      { id: number }[]
    >`INSERT INTO lookups (description, days) VALUES (${description}, ${days}) RETURNING id::int`;
    return { id: row!.id };
  },
  async list(limit) {
    return (await sql<Row[]>`SELECT ${COLUMNS} FROM lookups ORDER BY id DESC LIMIT ${limit}`).map(toSummary);
  },
  async get(id) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, result FROM lookups WHERE id = ${id}`;
    return row ? { ...toSummary(row), result: row.result ?? null } : null;
  },
  async cancel(id) {
    const done = await sql`
      UPDATE lookups SET status = 'cancelled', finished_at = now()
      WHERE id = ${id} AND status IN ('queued', 'working') RETURNING id`;
    if (done.length) return 'cancelled';
    const [exists] = await sql`SELECT 1 FROM lookups WHERE id = ${id}`;
    return exists ? 'finished' : 'unknown';
  },
};

// For a server without this store, and for tests that do not care.
export const noLookups: LookupStore = {
  create: async () => {
    throw new Error('lookups need the database');
  },
  list: async () => [],
  get: async () => null,
  cancel: async () => 'unknown',
};
