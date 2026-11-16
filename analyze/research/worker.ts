// The research worker: takes a queued research run, runs the loop (analyze/research/loop.ts) with the real models and tools, and keeps the run's
// row up to date as it goes: each trace event is appended to `steps`, with the money spent so far. The row is the state (status, lease), like a
// lookup's: a worker that dies loses at most the run in hand, which the next one takes over and starts again (what it spent stays counted, and
// comes off the run's cap).
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, NOVELTY, PROMPTS, RESEARCH } from '../config';
import { loadPrompt } from '../items';
import { isAnswerError } from '../lib/llm-error';
import { callTools } from '../lib/openrouter';
import { overBudget, recordSpend } from '../lib/spend';
import { type LoopDeps, type TraceEvent, runResearch } from './loop';
import { researchTools } from './tools';

interface Run {
  id: number;
  question: string;
  days: number;
  cap_usd: string;
  cost_usd: string;
}

// The oldest run no worker holds: a queued one, or one whose worker's lease ran out.
async function claim(owner: string): Promise<Run | null> {
  const [row] = await sql<Run[]>`
    UPDATE research_runs SET status = 'working', lease_owner = ${owner}, lease_expires_at = now() + make_interval(secs => ${RESEARCH.leaseSeconds})
    WHERE id = (
      SELECT id FROM research_runs
      WHERE status IN ('queued', 'working') AND (lease_expires_at IS NULL OR lease_expires_at < now())
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id::int, question, days::int, cap_usd::text, cost_usd::text`;
  return row ?? null;
}

const release = (id: number, owner: string) =>
  sql`UPDATE research_runs SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ${id} AND lease_owner = ${owner}`;

// What a run may use in place of the real model turn, tools and prompts (tests and the trial script pass their own).
export type Overrides = Partial<Pick<LoopDeps, 'turn' | 'makeTools' | 'prompts'>>;

// The real model turn: the main model and the searcher have their own model and effort.
export const realTurn: LoopDeps['turn'] = (role, o) =>
  callTools({
    ...o,
    model: role === 'orchestrator' ? MODELS.research : MODELS.researchSearch,
    effort: role === 'orchestrator' ? EFFORT.research : EFFORT.researchSearch,
    answerTries: 2,
  });

// The model each role uses, shown in the trace.
export const modelFor = (role: 'orchestrator' | 'searcher') =>
  role === 'orchestrator' ? MODELS.research : MODELS.researchSearch;

export const loadResearchPrompts = () => ({
  orchestrator: loadPrompt(PROMPTS.researchOrchestrator),
  searcher: loadPrompt(PROMPTS.researchSearcher),
});

// The model a cost is filed under in the ledger (llm_spend.model).
const ledgerModel = (what: string) =>
  what === 'orchestrator'
    ? MODELS.research
    : what === 'searcher'
      ? MODELS.researchSearch
      : what === 'embedding'
        ? NOVELTY.model
        : what;

// Returns how much work it did (0 = nothing to do, or over budget: the caller waits). A provider failure is thrown after the lease is given
// back: the loop logs it and waits, and nothing is counted against the run.
export async function researchOnce(owner: string, dailyCapUsd?: number, overrides: Overrides = {}): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const run = await claim(owner);
  if (!run) return 0;
  try {
    await work(run, owner, overrides);
    return 1;
  } finally {
    await release(run.id, owner);
  }
}

async function work(run: Run, owner: string, overrides: Overrides): Promise<void> {
  const before = Number(run.cost_usd); // spent by earlier attempts: it counts against the cap
  const capUsd = Math.round((Number(run.cap_usd) - before) * 100) / 100;
  if (capUsd < RESEARCH.minCapUsd) {
    await sql`
      UPDATE research_runs SET status = 'failed', error = 'The earlier attempts used up the cap before the run could finish.', finished_at = now()
      WHERE id = ${run.id} AND status = 'working'`;
    return;
  }
  // A run taken over starts again: its old trace belongs to an attempt that did not finish.
  await sql`UPDATE research_runs SET steps = '[]'::jsonb WHERE id = ${run.id} AND status = 'working'`;

  let spent = 0; // this attempt's cost, exactly as the ledger has it
  const saveCost = () => sql`UPDATE research_runs SET cost_usd = ${(before + spent).toFixed(6)} WHERE id = ${run.id}`;

  const deps: LoopDeps = {
    turn: overrides.turn ?? realTurn,
    makeTools: overrides.makeTools ?? ((evidence, onUsage) => researchTools({ evidence, days: run.days, onUsage })),
    prompts: overrides.prompts ?? loadResearchPrompts(),
    modelFor,
    onUsage: async (u, what) => {
      spent += u.costUsd;
      await recordSpend('research', ledgerModel(what))(u);
    },
    emit: async (event: TraceEvent) => {
      // Each event is appended to the trace and renews the lease (a run lasts minutes; the lease is for a worker that died).
      await sql`
        UPDATE research_runs SET steps = steps || ${JSON.stringify([event])}::jsonb, cost_usd = ${(before + spent).toFixed(6)},
          lease_expires_at = now() + make_interval(secs => ${RESEARCH.leaseSeconds})
        WHERE id = ${run.id} AND status = 'working' AND lease_owner = ${owner}`;
    },
    // The API cancels a run by setting its status; the loop stops at its next step.
    shouldStop: async () => {
      const [row] = await sql<{ status: string }[]>`SELECT status FROM research_runs WHERE id = ${run.id}`;
      return row?.status !== 'working';
    },
  };

  try {
    const outcome = await runResearch({ question: run.question, days: run.days, capUsd }, deps);
    if (outcome.status === 'cancelled') {
      await saveCost();
      return;
    }
    await sql`
      UPDATE research_runs SET status = 'done', partial = ${outcome.partial}, report = ${JSON.stringify(outcome.report)}::jsonb,
        cost_usd = ${(before + spent).toFixed(6)}, finished_at = now(), error = NULL
      WHERE id = ${run.id} AND status = 'working'`;
  } catch (e) {
    await saveCost();
    if (!isAnswerError(e)) throw e; // the provider, the database: nothing is counted against the run; the lease is given back
    // The model's answer was not usable: count it, and fail the run after RESEARCH.maxAttempts in a row.
    const message = (e as Error).message;
    const [row] = await sql<{ attempts: number }[]>`
      UPDATE research_runs SET attempts = attempts + 1 WHERE id = ${run.id} AND status = 'working' RETURNING attempts::int`;
    console.error(`[research ${run.id}] bad answer ${row?.attempts ?? '?'} of ${RESEARCH.maxAttempts}: ${message}`);
    if (row && row.attempts >= RESEARCH.maxAttempts)
      await sql`
        UPDATE research_runs SET status = 'failed', error = ${message.slice(0, 500)}, finished_at = now()
        WHERE id = ${run.id} AND status = 'working'`;
  }
}
