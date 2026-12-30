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
import { type AnswerDeps, type AnswerInput, answerQuestion } from './answer';
import { type LoopDeps, type SessionState, type TraceEvent, runResearch } from './loop';
import { type CommandRow, latestDraft, toChoices } from './session';
import { researchTools } from './tools';

interface Run {
  id: number;
  question: string;
  days: number;
  cap_usd: string | null; // null: no limit
  cost_usd: string;
  mode: 'auto' | 'supervised';
  state: SessionState | null;
}

// The oldest run no worker holds: a queued one, one whose worker's lease ran out, or a session that was waiting and has been told to go on (or to
// write the report).
async function claim(owner: string): Promise<Run | null> {
  const [row] = await sql<Run[]>`
    UPDATE research_runs SET status = 'working', waiting_since = NULL, lease_owner = ${owner},
      lease_expires_at = now() + make_interval(secs => ${RESEARCH.leaseSeconds})
    WHERE id = (
      SELECT r.id FROM research_runs r
      WHERE (r.status IN ('queued', 'working') AND (r.lease_expires_at IS NULL OR r.lease_expires_at < now()))
         OR (r.status = 'waiting' AND EXISTS (
              SELECT 1 FROM research_commands c
              WHERE c.run_id = r.id AND c.applied_at IS NULL AND c.kind IN ('continue', 'write_report')))
      ORDER BY r.id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id::int, question, days::int, cap_usd::text, cost_usd::text, mode, state`;
  return row ?? null;
}

// A session nobody has touched for RESEARCH.sessionIdleDays is closed the ordinary way: a `write_report` from 'system', which the next claim picks up.
async function closeIdleSessions(): Promise<void> {
  await sql`
    INSERT INTO research_commands (run_id, kind, args, actor)
    SELECT r.id, 'write_report', '{"reason":"idle"}'::jsonb, 'system' FROM research_runs r
    WHERE r.status = 'waiting' AND r.waiting_since < now() - make_interval(days => ${RESEARCH.sessionIdleDays})
      AND NOT EXISTS (SELECT 1 FROM research_commands c WHERE c.run_id = r.id AND c.applied_at IS NULL AND c.kind IN ('continue', 'write_report'))`;
}

const release = (id: number, owner: string) =>
  sql`UPDATE research_runs SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ${id} AND lease_owner = ${owner}`;

// What a run may use in place of the real model turn, tools and prompts (tests and the trial script pass their own).
export type Overrides = Partial<Pick<LoopDeps, 'turn' | 'makeTools' | 'prompts'>> & {
  answerTurn?: AnswerDeps['turn']; // the model turn that answers a question about a run
  answerPrompt?: string;
};

// The real model turn: the main model and the searcher have their own model and effort.
export const realTurn: LoopDeps['turn'] = (role, o) =>
  callTools({
    ...o,
    model: role === 'orchestrator' ? MODELS.research : MODELS.researchSearch,
    effort: RESEARCH.effort[role],
    answerTries: 2,
  });

// The model each role uses, shown in the trace.
export const modelFor = (role: 'orchestrator' | 'searcher') =>
  role === 'orchestrator' ? MODELS.research : MODELS.researchSearch;

export const loadResearchPrompts = () => ({
  orchestrator: loadPrompt(PROMPTS.researchOrchestrator),
  searcher: loadPrompt(PROMPTS.researchSearcher),
  reading: loadPrompt(PROMPTS.researchReading),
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
  await closeIdleSessions();
  // A person waiting for an answer to a question goes first: it is one short model turn.
  const question = await claimQuestion(owner);
  if (question) {
    await workQuestion(question, owner, overrides);
    return 1;
  }
  // A check somebody is waiting for goes first: it is one small search.
  const check = await claimCheck(owner);
  if (check) {
    await workCheck(check, owner, overrides);
    return 1;
  }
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
  // What is left of the cap after the earlier attempts and rounds; null when the run has no cap.
  const capUsd = run.cap_usd === null ? null : Math.round((Number(run.cap_usd) - before) * 100) / 100;
  if (capUsd !== null && capUsd < RESEARCH.minCapUsd) {
    await sql`
      UPDATE research_runs SET status = 'failed', error = 'The earlier attempts used up the cap before the run could finish.', finished_at = now()
      WHERE id = ${run.id} AND status = 'working'`;
    return;
  }
  // What the person asked since the last checkpoint (a session that was waiting), and the state to carry on from. A run with no saved state starts
  // again: its old trace belongs to an attempt that did not finish. One with a saved state (a session, or a run whose worker died after a round)
  // carries on from it, and keeps its trace.
  const commands = (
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
    >`
      SELECT id::int, kind, args, actor, created_at::text, applied_at::text, error FROM research_commands WHERE run_id = ${run.id} ORDER BY id`
  ).map((c): CommandRow => ({
    id: c.id,
    kind: c.kind,
    args: c.args,
    actor: c.actor,
    createdAt: c.created_at,
    appliedAt: c.applied_at,
    error: c.error,
  }));
  const state = run.state;
  const choices = state ? toChoices(commands, state.leads, state.round) : null;
  if (state && run.mode === 'supervised' && !choices) {
    // It was saved, but nobody has asked it to go on (the worker died between the save and the change of status): back to waiting.
    await sql`UPDATE research_runs SET status = 'waiting', waiting_since = now() WHERE id = ${run.id} AND status = 'working'`;
    return;
  }
  if (!state) await sql`UPDATE research_runs SET steps = '[]'::jsonb WHERE id = ${run.id} AND status = 'working'`;
  else {
    // The trace may hold a round that started after this state was saved and did not finish (its worker died, or its save failed): that round runs
    // again now, so its first attempt is taken out of the trace, or the page would show the round twice.
    await sql`
      UPDATE research_runs r SET steps = COALESCE(
        (SELECT jsonb_agg(e.step ORDER BY e.n) FROM jsonb_array_elements(r.steps) WITH ORDINALITY AS e(step, n)
         WHERE e.n < (SELECT min(x.n) FROM jsonb_array_elements(r.steps) WITH ORDINALITY AS x(step, n)
                      WHERE x.step->>'kind' = 'round' AND (x.step->>'round')::int > ${state.round})),
        '[]'::jsonb)
      WHERE r.id = ${run.id} AND r.status = 'working'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.steps) AS x(step)
                    WHERE x.step->>'kind' = 'round' AND (x.step->>'round')::int > ${state.round})`;
  }
  const lastCommand = Math.max(0, ...commands.map((c) => c.id));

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
    // The checkpoint: the state after a round, and the commands that round used are applied (a command is applied only now, so a worker that dies
    // in the middle of a round finds them again).
    save: async (next) => {
      await sql`
        UPDATE research_runs SET state = ${JSON.stringify(next)}::jsonb, round = ${next.round}, cost_usd = ${(before + spent).toFixed(6)}
        WHERE id = ${run.id} AND status = 'working' AND lease_owner = ${owner}`;
      await sql`UPDATE research_commands SET applied_at = now() WHERE run_id = ${run.id} AND applied_at IS NULL AND id <= ${lastCommand}`;
    },
    // The API cancels a run by setting its status; the loop stops at its next step.
    shouldStop: async () => {
      const [row] = await sql<{ status: string }[]>`SELECT status FROM research_runs WHERE id = ${run.id}`;
      return row?.status !== 'working';
    },
  };

  try {
    const outcome = await runResearch(
      {
        question: run.question,
        days: run.days,
        capUsd,
        mode: run.mode,
        draft: latestDraft(commands),
        ...(state ? { resume: { state, choices } } : {}),
      },
      deps,
    );
    if (outcome.status === 'checked') throw new Error('a run was given a check');
    if (outcome.status === 'cancelled') {
      await saveCost();
      return;
    }
    if (outcome.status === 'waiting') {
      await sql`
        UPDATE research_runs SET status = 'waiting', waiting_since = now(), cost_usd = ${(before + spent).toFixed(6)}, error = NULL
        WHERE id = ${run.id} AND status = 'working'`;
      return;
    }
    await sql`
      UPDATE research_runs SET status = 'done', partial = ${outcome.partial}, report = ${JSON.stringify(outcome.report)}::jsonb,
        cost_usd = ${(before + spent).toFixed(6)}, finished_at = now(), error = NULL
      WHERE id = ${run.id} AND status = 'working'`;
    await sql`UPDATE research_commands SET applied_at = now() WHERE run_id = ${run.id} AND applied_at IS NULL AND id <= ${lastCommand}`;
  } catch (e) {
    await saveCost();
    if (!isAnswerError(e)) throw e; // the provider, the database: nothing is counted against the run; the lease is given back
    // The model's answer was not usable: count it, and fail the run after RESEARCH.maxAttempts in a row.
    const message = (e as Error).message;
    const [row] = await sql<{ attempts: number }[]>`
      UPDATE research_runs SET attempts = attempts + 1 WHERE id = ${run.id} AND status = 'working' RETURNING attempts::int`;
    console.error(`[research ${run.id}] bad answer ${row?.attempts ?? '?'} of ${RESEARCH.maxAttempts}: ${message}`);
    if (row && row.attempts >= RESEARCH.maxAttempts) {
      if (state && run.mode === 'supervised') {
        // A session keeps what it has: back to waiting with the reason, the choices still there; the command that asked for the round is closed
        // with the error, so the person starts it again (or writes the report).
        await sql`
          UPDATE research_commands SET applied_at = now(), error = ${message.slice(0, 500)}
          WHERE run_id = ${run.id} AND applied_at IS NULL AND kind IN ('continue', 'write_report') AND id <= ${lastCommand}`;
        await sql`
          UPDATE research_runs SET status = 'waiting', waiting_since = now(), attempts = 0, error = ${message.slice(0, 500)}
          WHERE id = ${run.id} AND status = 'working'`;
      } else
        await sql`
          UPDATE research_runs SET status = 'failed', error = ${message.slice(0, 500)}, finished_at = now()
          WHERE id = ${run.id} AND status = 'working'`;
    }
  }
}

interface CheckRow {
  id: number;
  run_id: number;
  lead_id: string | null; // a check of a lead, or
  question: string | null; // an agent the person sent to find something out in their own words
}

// The oldest check nobody holds, that nobody has decided on: queued, or one whose worker's lease ran out.
async function claimCheck(owner: string): Promise<CheckRow | null> {
  const [row] = await sql<CheckRow[]>`
    UPDATE research_checks SET status = 'working', lease_owner = ${owner},
      lease_expires_at = now() + make_interval(secs => ${RESEARCH.leaseSeconds})
    WHERE id = (
      SELECT id FROM research_checks
      WHERE decision IS NULL AND (status = 'queued' OR (status = 'working' AND lease_expires_at < now()))
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id::int, run_id::int, lead_id, question`;
  return row ?? null;
}

// One search for one lead of a waiting session, from the session's saved state. The findings and what was retrieved are kept on the check; the
// session's state is not touched until the person uses them (api/research/store.ts).
async function workCheck(check: CheckRow, owner: string, overrides: Overrides): Promise<void> {
  const [run] = await sql<{ days: number; status: string; state: SessionState | null }[]>`
    SELECT days::int, status, state FROM research_runs WHERE id = ${check.run_id}`;
  const lead = check.lead_id ? run?.state?.leads.find((l) => l.id === check.lead_id) : undefined;
  if (!run || run.status !== 'waiting' || !run.state || (check.lead_id && !lead)) {
    const why = check.lead_id ? 'The session is no longer waiting on this lead.' : 'The session is no longer waiting.';
    await sql`UPDATE research_checks SET status = 'failed', error = ${why}, lease_owner = NULL WHERE id = ${check.id}`;
    return;
  }
  let spent = 0;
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
      await sql`
        UPDATE research_checks SET steps = steps || ${JSON.stringify([event])}::jsonb, cost_usd = ${spent.toFixed(6)},
          lease_expires_at = now() + make_interval(secs => ${RESEARCH.leaseSeconds})
        WHERE id = ${check.id}`;
    },
    // Discarded while it ran, or the session went on to the next round: stop spending.
    shouldStop: async () => {
      const [r] = await sql<{ decision: string | null; run_status: string }[]>`
        SELECT c.decision, r.status AS run_status FROM research_checks c JOIN research_runs r ON r.id = c.run_id WHERE c.id = ${check.id}`;
      return !r || r.decision !== null || r.run_status !== 'waiting';
    },
  };
  // A lead is checked; a question the person wrote is looked into as they wrote it. What the person wrote is untrusted text like the rest.
  const question = lead
    ? `Check this lead, in our items and on the web${lead.keys.some((k) => k.startsWith('d')) ? ' (it came from a discussion post: a claim by one person)' : ''}: ${lead.text}`
    : `Find out, in our items and on the web: ${check.question}`;
  try {
    const outcome = await runResearch(
      {
        question: lead ? lead.text : (check.question ?? question),
        days: run.days,
        capUsd: null,
        check: { question },
        resume: { state: run.state, choices: null },
      },
      deps,
    );
    if (outcome.status !== 'checked') {
      await sql`UPDATE research_checks SET status = 'failed', error = 'It was stopped.', lease_owner = NULL WHERE id = ${check.id}`;
    } else {
      await sql`
        UPDATE research_checks SET status = 'done', findings = ${outcome.findings}, evidence = ${JSON.stringify(outcome.found)}::jsonb,
          cost_usd = ${spent.toFixed(6)}, lease_owner = NULL, lease_expires_at = NULL
        WHERE id = ${check.id}`;
    }
  } catch (e) {
    if (!isAnswerError(e)) {
      // The provider, the database: give the check back; the next tick takes it again.
      await sql`UPDATE research_checks SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL WHERE id = ${check.id}`;
      throw e;
    }
    await sql`UPDATE research_checks SET status = 'failed', error = ${(e as Error).message.slice(0, 500)}, lease_owner = NULL WHERE id = ${check.id}`;
  } finally {
    await sql`UPDATE research_runs SET cost_usd = cost_usd + ${spent.toFixed(6)} WHERE id = ${check.run_id}`;
  }
}

type AnswerInputSources = AnswerInput['sources'];

interface QuestionRow {
  id: number;
  run_id: number;
  question: string;
}

// The oldest question nobody holds: queued, or one whose worker's lease ran out.
async function claimQuestion(owner: string): Promise<QuestionRow | null> {
  const [row] = await sql<QuestionRow[]>`
    UPDATE research_questions SET status = 'working', lease_owner = ${owner},
      lease_expires_at = now() + make_interval(secs => ${RESEARCH.leaseSeconds})
    WHERE id = (
      SELECT id FROM research_questions
      WHERE status = 'queued' OR (status = 'working' AND lease_expires_at < now())
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id::int, run_id::int, question`;
  return row ?? null;
}

// The real model turn for an answer: the main model, no tools.
const realAnswerTurn =
  (onUsage: (u: { costUsd: number; inputTokens: number; outputTokens: number }) => Promise<void>): AnswerDeps['turn'] =>
  async (messages) =>
    (
      await callTools({
        model: MODELS.research,
        effort: EFFORT.research, // low: the answer has RESEARCH.answerMaxTokens in all, and the thinking of a high effort would come out of them
        messages,
        tools: [],
        toolChoice: 'none',
        maxTokens: RESEARCH.answerMaxTokens,
        answerTries: 2,
        onUsage,
      })
    ).content;

// One question about a run (api/research/routes.ts: POST /research/:id/questions), answered from what the run holds: the report and every source the model was shown
// for a finished run; the report so far and the session's evidence for one that waits. The answer is kept on the question row; the run's cost goes up by what it cost.
async function workQuestion(q: QuestionRow, owner: string, overrides: Overrides): Promise<void> {
  const fail = (message: string) =>
    sql`UPDATE research_questions SET status = 'failed', error = ${message.slice(0, 500)}, lease_owner = NULL, lease_expires_at = NULL WHERE id = ${q.id}`;
  const [run] = await sql<
    {
      question: string;
      days: number;
      status: string;
      report: { text: string; items: { cited: boolean }[]; web: unknown[]; talk?: unknown[] } | null;
      state: SessionState | null;
      steps: TraceEvent[] | null;
    }[]
  >`SELECT question, days::int, status, report, state, steps FROM research_runs WHERE id = ${q.run_id}`;
  if (!run || (!(run.status === 'done' && run.report) && !(run.status === 'waiting' && run.state))) {
    await fail('The run has no report and is not waiting: there is nothing to answer from.');
    return;
  }
  const interim = [...(run.steps ?? [])].reverse().find((e) => e.kind === 'interim');
  const sources =
    run.status === 'done' && run.report
      ? {
          items: run.report.items as AnswerInputSources['items'],
          web: run.report.web as AnswerInputSources['web'],
          talk: (run.report.talk ?? []) as AnswerInputSources['talk'],
        }
      : {
          items: run.state!.evidence.items.map((i) => ({ ...i, cited: false })),
          web: run.state!.evidence.web.map((w) => ({
            key: w.key,
            title: w.title,
            url: w.url,
            description: w.description,
            cited: false,
          })),
          talk: run.state!.evidence.talk.map((t) => ({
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
        };
  const earlier = (
    await sql<{ question: string; answer: string }[]>`
      SELECT question, answer FROM research_questions
      WHERE run_id = ${q.run_id} AND status = 'done' AND answer IS NOT NULL AND id < ${q.id} ORDER BY id DESC LIMIT 6`
  ).reverse();
  let spent = 0;
  const onUsage = async (u: { costUsd: number; inputTokens: number; outputTokens: number }) => {
    spent += u.costUsd;
    await recordSpend('research', MODELS.research)(u);
  };
  try {
    const { answer, removed } = await answerQuestion(
      {
        question: q.question,
        runQuestion: run.question,
        days: run.days,
        today: new Date().toISOString().slice(0, 10),
        text:
          run.status === 'done' && run.report ? run.report.text : interim && 'text' in interim ? interim.text : null,
        sources,
        earlier,
      },
      {
        prompt: overrides.answerPrompt ?? loadPrompt(PROMPTS.researchAnswer),
        turn: overrides.answerTurn ?? realAnswerTurn(onUsage),
      },
    );
    await sql`
      UPDATE research_questions SET status = 'done', answer = ${answer}, removed = ${removed}, cost_usd = ${spent.toFixed(6)},
        answered_at = now(), lease_owner = NULL, lease_expires_at = NULL
      WHERE id = ${q.id}`;
  } catch (e) {
    if (!isAnswerError(e)) {
      // The provider, the database: give the question back; the next tick takes it again.
      await sql`UPDATE research_questions SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL WHERE id = ${q.id}`;
      throw e;
    }
    await fail((e as Error).message);
  } finally {
    await sql`UPDATE research_runs SET cost_usd = cost_usd + ${spent.toFixed(6)} WHERE id = ${q.run_id}`;
  }
}
