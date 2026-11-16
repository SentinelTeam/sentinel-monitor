// Research runs: an analyst asks a question that needs several searches and gets a sourced report (analyze/research/ does the work).
//   POST   /research        { question, days?, capUsd? }   queue a run; the research worker takes it within seconds
//   GET    /research        the runs made, newest first
//   GET    /research/:id    one run: its status and trace (growing while it works), and the report when done
//   POST   /research/:id/commands  a person steering a supervised session: { kind: 'lead_choice', lead, choice } | { kind: 'continue' } | { kind: 'write_report' }
//   DELETE /research/:id    cancel it (the worker stops at its next step; what was spent stays spent)
// Who may do this is decided before a request gets here (api/auth/access.ts): analysts and administrators.
import express, { Router, type Response } from 'express';
import { z } from 'zod';
import { client as sql } from '../store/db';
import { RESEARCH } from '../analyze/config';
import {
  Research,
  ResearchCommandBody,
  ResearchCreated,
  ResearchList,
  ResearchMode,
  type ResearchSession,
  type ResearchSummary,
} from './contract';
import type { Me } from './auth/access';
import { canStartRound, type Lead, type SessionState } from '../analyze/research/loop';
import { type CommandRow, currentChoices, openLeads } from '../analyze/research/session';

// Who is asking, for what only the person who started a session may do. With the login off (development) there is one person.
export type Asker = Pick<Me, 'email' | 'name'> & { admin: boolean };
export type CommandResult = 'ok' | 'unknown' | 'forbidden' | 'not_waiting' | 'bad_lead' | 'cannot_continue';

export interface ResearchStore {
  // null: too many runs are queued or working (RESEARCH.maxActive); each one costs money.
  create(
    question: string,
    days: number,
    capUsd: number,
    mode: 'auto' | 'supervised',
    by: Asker,
  ): Promise<{ id: number } | null>;
  list(limit: number): Promise<ResearchSummary[]>;
  get(id: number, by: Asker): Promise<Research | null>;
  // 'finished' = it was already done, failed or cancelled.
  cancel(id: number): Promise<'cancelled' | 'unknown' | 'finished'>;
  command(id: number, by: Asker, body: ResearchCommandBody): Promise<CommandResult>;
}

interface Row {
  id: number;
  created_at: string;
  question: string;
  days: number;
  cap_usd: string;
  mode: 'auto' | 'supervised';
  round: number;
  created_by_name: string | null;
  status: ResearchSummary['status'];
  partial: boolean;
  cost_usd: string;
  error: string | null;
  steps?: Research['steps'];
  report?: Research['report'];
  state?: SessionState | null;
  waiting_since?: string | null;
  created_by?: string | null;
}

const COLUMNS = sql`id::int, created_at::text, question, days::int, cap_usd::text, mode, round::int, created_by_name, status, partial, cost_usd::text, error`;

const toSummary = (r: Row): ResearchSummary => ({
  id: r.id,
  createdAt: new Date(r.created_at).toISOString(),
  question: r.question,
  days: r.days,
  capUsd: Number(r.cap_usd),
  mode: r.mode,
  round: r.round,
  createdByName: r.created_by_name,
  status: r.status,
  partial: r.partial,
  costUsd: Number(r.cost_usd),
  error: r.error,
});

const toCommand = (c: {
  id: number;
  kind: string;
  args: Record<string, unknown>;
  actor: string;
  created_at: string;
  applied_at: string | null;
  error: string | null;
}): CommandRow => ({
  id: c.id,
  kind: c.kind,
  args: c.args,
  actor: c.actor,
  createdAt: new Date(c.created_at).toISOString(),
  appliedAt: c.applied_at ? new Date(c.applied_at).toISOString() : null,
  error: c.error,
});

const mayAct = (row: Pick<Row, 'created_by'>, by: Asker) =>
  by.admin || (!!row.created_by && row.created_by === by.email);

// What the page needs while a supervised session waits (and to read what became of it afterwards).
function toSession(row: Row, commands: CommandRow[], by: Asker): ResearchSession | null {
  if (row.mode !== 'supervised') return null;
  const state = row.state ?? null;
  const leads: Lead[] = state?.leads ?? [];
  const open = new Set(openLeads(leads, state?.round ?? 0).map((l) => l.id));
  const choices: Record<string, 'follow' | 'agent' | 'drop'> = {};
  for (const [lead, choice] of currentChoices(commands)) if (open.has(lead)) choices[lead] = choice;
  const idleMs = RESEARCH.sessionIdleDays * 86_400_000;
  const since = row.waiting_since ? new Date(row.waiting_since) : null;
  const ev = state?.evidence;
  return {
    maxRounds: RESEARCH.maxRounds,
    leads,
    choices,
    commands: commands.map((c) => ({
      id: c.id,
      kind: c.kind,
      args: c.args,
      actor: c.actor,
      createdAt: c.createdAt,
      appliedAt: c.appliedAt,
      error: c.error,
    })),
    evidence: {
      items: (ev?.items ?? []).map((i) => ({
        ...i,
        kind: i.kind as ResearchSession['evidence']['items'][number]['kind'],
        cited: false,
      })),
      web: (ev?.web ?? []).map((w) => ({
        key: w.key,
        title: w.title,
        url: w.url,
        description: w.description,
        cited: false,
      })),
      talk: (ev?.talk ?? []).map((t) => ({
        key: t.key,
        kind: t.kind,
        source: t.source,
        author: t.author,
        title: t.title,
        text: t.text,
        url: t.url,
        publishedAt: t.publishedAt,
        cited: false,
      })),
    },
    canContinue: row.status === 'waiting' && canStartRound(row.round, Number(row.cost_usd), Number(row.cap_usd)),
    waitingSince: since ? since.toISOString() : null,
    closesAt: since && row.status === 'waiting' ? new Date(since.getTime() + idleMs).toISOString() : null,
    mayAct: mayAct(row, by),
  };
}

export const dbResearch: ResearchStore = {
  async create(question, days, capUsd, mode, by) {
    // One statement, so two requests at once cannot both slip under the limit.
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO research_runs (question, days, cap_usd, mode, created_by, created_by_name)
      SELECT ${question}, ${days}, ${capUsd}, ${mode}, ${by.email}, ${by.name}
      WHERE (SELECT count(*) FROM research_runs WHERE status IN ('queued', 'working')) < ${RESEARCH.maxActive}
      RETURNING id::int`;
    return row ?? null;
  },
  async list(limit) {
    return (await sql<Row[]>`SELECT ${COLUMNS} FROM research_runs ORDER BY id DESC LIMIT ${limit}`).map(toSummary);
  },
  async get(id, by) {
    const [row] = await sql<Row[]>`
      SELECT ${COLUMNS}, steps, report, state, waiting_since::text, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return null;
    const commands =
      row.mode === 'supervised'
        ? (
            await sql<
              {
                id: number;
                kind: string;
                args: Record<string, unknown>;
                actor: string;
                created_at: string;
                applied_at: string | null;
                error: string | null;
              }[]
            >`SELECT id::int, kind, args, actor, created_at::text, applied_at::text, error FROM research_commands WHERE run_id = ${id} ORDER BY id`
          ).map(toCommand)
        : [];
    return {
      ...toSummary(row),
      steps: row.steps ?? [],
      report: row.report ?? null,
      session: toSession(row, commands, by),
    };
  },
  async cancel(id) {
    const done = await sql`
      UPDATE research_runs SET status = 'cancelled', finished_at = now()
      WHERE id = ${id} AND status IN ('queued', 'working', 'waiting') RETURNING id`;
    if (done.length) return 'cancelled';
    const [exists] = await sql`SELECT 1 FROM research_runs WHERE id = ${id}`;
    return exists ? 'finished' : 'unknown';
  },
  async command(id, by, body) {
    const [row] = await sql<Row[]>`
      SELECT ${COLUMNS}, state, created_by FROM research_runs WHERE id = ${id}`;
    if (!row) return 'unknown';
    if (!mayAct(row, by)) return 'forbidden';
    if (row.mode !== 'supervised' || row.status !== 'waiting' || !row.state) return 'not_waiting';
    if (body.kind === 'lead_choice' && !openLeads(row.state.leads, row.state.round).some((l) => l.id === body.lead))
      return 'bad_lead';
    if (body.kind === 'continue' && !canStartRound(row.round, Number(row.cost_usd), Number(row.cap_usd)))
      return 'cannot_continue';
    const args = body.kind === 'lead_choice' ? { lead: body.lead, choice: body.choice } : {};
    // Only while it is still waiting: the worker may have taken it between the read and this insert.
    const [made] = await sql<{ id: number }[]>`
      INSERT INTO research_commands (run_id, kind, args, actor)
      SELECT ${id}, ${body.kind}, ${JSON.stringify(args)}::jsonb, ${by.email}
      WHERE EXISTS (SELECT 1 FROM research_runs WHERE id = ${id} AND status = 'waiting')
      RETURNING id::int`;
    return made ? 'ok' : 'not_waiting';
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
  command: async () => 'unknown',
};

const Body = z.strictObject({
  mode: ResearchMode.default('auto'),
  question: z.string().trim().min(RESEARCH.minChars).max(RESEARCH.maxChars),
  days: z.number().int().min(1).max(RESEARCH.maxDays).default(RESEARCH.defaultDays),
  capUsd: z
    .number()
    .refine((v) => RESEARCH.caps.includes(v), { message: `must be one of ${RESEARCH.caps.join(', ')}` })
    .default(RESEARCH.defaultCap),
});

const bad = (res: Response, error: string) => void res.status(400).json({ error });

// The person asking. The login can be off in development: then the one person is whoever the API says (api/auth/mode.ts), never nobody.
const asker = (res: Response): Asker => {
  const me = res.locals.me as Me | null | undefined;
  return { email: me?.email ?? 'unknown', name: me?.name ?? me?.email ?? 'unknown', admin: me?.role === 'admin' };
};

export function researchRouter(store: ResearchStore): Router {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));

  router.get('/', async (_req, res) => {
    res.json(ResearchList.parse({ runs: await store.list(50) }));
  });

  router.get('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const found = await store.get(id, asker(res));
    if (!found) return void res.status(404).json({ error: `no research run ${id}` });
    res.json(Research.parse(found));
  });

  router.post('/:id/commands', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
    const body = ResearchCommandBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const r = await store.command(id, asker(res), body.data);
    if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
    if (r === 'forbidden')
      return void res
        .status(403)
        .json({ error: 'only the person who asked, or an administrator, can steer this session' });
    if (r === 'not_waiting') return void res.status(409).json({ error: `research run ${id} is not waiting for you` });
    if (r === 'bad_lead')
      return void res.status(409).json({ error: 'that lead is not one of the leads still to decide' });
    if (r === 'cannot_continue')
      return void res.status(409).json({ error: 'no round is left (rounds or money): write the report' });
    res.status(201).json({ id, accepted: body.data.kind });
  });

  router.post('/', async (req, res) => {
    const body = Body.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const made = await store.create(body.data.question, body.data.days, body.data.capUsd, body.data.mode, asker(res));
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
