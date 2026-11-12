// Event lookups: an analyst describes an event and gets what the kept items say about it (analyze/steps/lookup.ts does the work).
//   POST   /lookups        { description, days? }   queue a lookup; the worker takes it within seconds
//   GET    /lookups        the lookups made, newest first
//   GET    /lookups/:id    one lookup: its status, and the answer and the items found when done
//   DELETE /lookups/:id    cancel it
// Who may do this is decided before a request gets here (api/auth/access.ts): analysts and administrators.
import express, { Router, type Response } from 'express';
import { z } from 'zod';
import { client as sql } from '../store/db';
import { LOOKUP } from '../analyze/config';
import { Lookup, LookupCreated, LookupList, type LookupSummary } from './contract';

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

// For a server with no database (the mock source) and for tests that do not care.
export const noLookups: LookupStore = {
  create: async () => {
    throw new Error('lookups need the database');
  },
  list: async () => [],
  get: async () => null,
  cancel: async () => 'unknown',
};

const Body = z.strictObject({
  description: z.string().trim().min(LOOKUP.minChars).max(LOOKUP.maxChars),
  days: z.number().int().min(1).max(LOOKUP.maxDays).default(LOOKUP.defaultDays),
});

const bad = (res: Response, error: string) => void res.status(400).json({ error });

export function lookupsRouter(store: LookupStore): Router {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));

  router.get('/', async (_req, res) => {
    res.json(LookupList.parse({ lookups: await store.list(50) }));
  });

  router.get('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad lookup id "${req.params.id}"`);
    const found = await store.get(id);
    if (!found) return void res.status(404).json({ error: `no lookup ${id}` });
    res.json(Lookup.parse(found));
  });

  router.post('/', async (req, res) => {
    const body = Body.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    res.status(201).json(LookupCreated.parse(await store.create(body.data.description, body.data.days)));
  });

  router.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad lookup id "${req.params.id}"`);
    const r = await store.cancel(id);
    if (r === 'unknown') return void res.status(404).json({ error: `no lookup ${id}` });
    if (r === 'finished') return void res.status(409).json({ error: `lookup ${id} is already finished` });
    res.json({ id, status: 'cancelled' });
  });

  // A body that is not JSON: say so, instead of the default HTML page.
  router.use(((err, _req, res, next) => {
    if (err && typeof err === 'object' && 'type' in err && String(err.type).startsWith('entity.'))
      return bad(res, 'the body must be JSON, up to 16 KB');
    next(err);
  }) as express.ErrorRequestHandler);

  return router;
}
