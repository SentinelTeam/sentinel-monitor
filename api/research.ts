// Research runs: an analyst asks a question that needs several searches and gets a sourced report (analyze/research/ does the work).
//   POST   /research        { question, days?, capUsd? }   queue a run; the research worker takes it within seconds
//   GET    /research        the runs made, newest first
//   GET    /research/:id    one run: its status and trace (growing while it works), and the report when done
//   DELETE /research/:id    cancel it (the worker stops at its next step; what was spent stays spent)
// Who may do this is decided before a request gets here (api/auth/access.ts): analysts and administrators.
import express, { Router, type Response } from 'express';
import { z } from 'zod';
import { client as sql } from '../store/db';
import { RESEARCH } from '../analyze/config';
import { Research, ResearchCreated, ResearchList, type ResearchSummary } from './contract';

export interface ResearchStore {
  // null: too many runs are queued or working (RESEARCH.maxActive); each one costs money.
  create(question: string, days: number, capUsd: number): Promise<{ id: number } | null>;
  list(limit: number): Promise<ResearchSummary[]>;
  get(id: number): Promise<Research | null>;
  // 'finished' = it was already done, failed or cancelled.
  cancel(id: number): Promise<'cancelled' | 'unknown' | 'finished'>;
}

interface Row {
  id: number;
  created_at: string;
  question: string;
  days: number;
  cap_usd: string;
  status: ResearchSummary['status'];
  partial: boolean;
  cost_usd: string;
  error: string | null;
  steps?: Research['steps'];
  report?: Research['report'];
}

const COLUMNS = sql`id::int, created_at::text, question, days::int, cap_usd::text, status, partial, cost_usd::text, error`;

const toSummary = (r: Row): ResearchSummary => ({
  id: r.id,
  createdAt: new Date(r.created_at).toISOString(),
  question: r.question,
  days: r.days,
  capUsd: Number(r.cap_usd),
  status: r.status,
  partial: r.partial,
  costUsd: Number(r.cost_usd),
  error: r.error,
});

export const dbResearch: ResearchStore = {
  async create(question, days, capUsd) {
    // One statement, so two requests at once cannot both slip under the limit.
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO research_runs (question, days, cap_usd)
      SELECT ${question}, ${days}, ${capUsd}
      WHERE (SELECT count(*) FROM research_runs WHERE status IN ('queued', 'working')) < ${RESEARCH.maxActive}
      RETURNING id::int`;
    return row ?? null;
  },
  async list(limit) {
    return (await sql<Row[]>`SELECT ${COLUMNS} FROM research_runs ORDER BY id DESC LIMIT ${limit}`).map(toSummary);
  },
  async get(id) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, steps, report FROM research_runs WHERE id = ${id}`;
    return row ? { ...toSummary(row), steps: row.steps ?? [], report: row.report ?? null } : null;
  },
  async cancel(id) {
    const done = await sql`
      UPDATE research_runs SET status = 'cancelled', finished_at = now()
      WHERE id = ${id} AND status IN ('queued', 'working') RETURNING id`;
    if (done.length) return 'cancelled';
    const [exists] = await sql`SELECT 1 FROM research_runs WHERE id = ${id}`;
    return exists ? 'finished' : 'unknown';
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noResearch: ResearchStore = {
  create: async () => {
    throw new Error('research needs the database');
  },
  list: async () => [],
  get: async () => null,
  cancel: async () => 'unknown',
};

const Body = z.strictObject({
  question: z.string().trim().min(RESEARCH.minChars).max(RESEARCH.maxChars),
  days: z.number().int().min(1).max(RESEARCH.maxDays).default(RESEARCH.defaultDays),
  capUsd: z
    .number()
    .refine((v) => RESEARCH.caps.includes(v), { message: `must be one of ${RESEARCH.caps.join(', ')}` })
    .default(RESEARCH.defaultCap),
});

const bad = (res: Response, error: string) => void res.status(400).json({ error });

export function researchRouter(store: ResearchStore): Router {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));

  router.get('/', async (_req, res) => {
    res.json(ResearchList.parse({ runs: await store.list(50) }));
  });

  router.get('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const found = await store.get(id);
    if (!found) return void res.status(404).json({ error: `no research run ${id}` });
    res.json(Research.parse(found));
  });

  router.post('/', async (req, res) => {
    const body = Body.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const made = await store.create(body.data.question, body.data.days, body.data.capUsd);
    if (!made)
      return void res
        .status(429)
        .json({ error: `${RESEARCH.maxActive} runs are already waiting or working; try again when one is done` });
    res.status(201).json(ResearchCreated.parse(made));
  });

  router.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const r = await store.cancel(id);
    if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
    if (r === 'finished') return void res.status(409).json({ error: `research run ${id} is already finished` });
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
