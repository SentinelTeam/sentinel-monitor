// The job that writes forecasting questions for a weekly report and stores them (GitHub issue 29). One run per weekly, behind a lease:
//   the top storylines of the general weekly  →  questions.ts writes and verifies the questions  →  duplicates are marked  →  forecast_questions
// Every question is stored, the ones the verifier dropped too, and a row is never edited afterwards. What a run cost goes to the ledger
// (llm_spend, stage 'forecast'), so it counts toward the daily budget.
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, NOVELTY, PROMPTS, RESEARCH } from '../config';
import { loadPrompt } from '../items';
import { embedTexts } from '../lib/embed';
import { callJson, callTools } from '../lib/openrouter';
import { dropLease, takeLease } from '../lib/queue';
import { overBudget, recordSpend } from '../lib/spend';
import { researchTools } from '../research/tools';
import { WeeklyContent } from '../steps/weekly-schema';
import { type Deps, type Question, type Seed, forStoryline, passes } from './questions';

export const FORECAST_JOB = {
  enabled: process.env.FORECAST === 'on', // the pipeline writes questions after each general weekly only when this is on
  storylines: 5, // storylines of a weekly that get questions: its top ones first, then the highest severity
  tools: ['search_items', 'web_search', 'read_item'], // of the research tools; the discussions are left out
  // Duplicates: a question that passed is compared with the kept questions that are still open. The nearest by meaning that are at least
  // this similar (0 to 1) are shown to a model, which says whether they ask the same thing. Not calibrated yet: low on purpose, the model decides.
  duplicateSimilarity: 0.7,
  duplicateCandidates: 3,
  leaseSeconds: 60 * 60,
};
const LEASE_NAME = 'forecast';

type Usage = { costUsd: number; inputTokens: number; outputTokens: number };

// What the job needs from outside, replaceable so a test needs no network.
export interface JobDeps {
  model: string; // the model that writes and verifies, stored with the run
  agents: Pick<Deps, 'turn' | 'makeTools' | 'prompts'>;
  embed: (texts: string[]) => Promise<number[][]>;
  // Do these two questions ask the same thing? (the same event, the same threshold, windows that overlap)
  same: (a: string, b: string) => Promise<boolean>;
}

const Same = z.object({ same: z.boolean() });

export function realDeps(onUsage: (u: Usage, model: string) => Promise<void>): JobDeps {
  const model = MODELS.research;
  return {
    model,
    agents: {
      prompts: {
        draft: loadPrompt(PROMPTS.forecastDraft),
        refine: loadPrompt(PROMPTS.forecastRefine),
        verify: loadPrompt(PROMPTS.forecastVerify),
        baseline: loadPrompt(PROMPTS.forecastBaseline),
      },
      turn: (o) => callTools({ ...o, model, effort: EFFORT.research, onUsage: (u) => onUsage(u, model) }),
      makeTools: (evidence) =>
        researchTools({
          evidence,
          days: RESEARCH.maxDays,
          onUsage: (u, what) => onUsage(u, what === 'embedding' ? NOVELTY.model : 'web-search'),
        }).filter((t) => FORECAST_JOB.tools.includes(t.name)),
    },
    embed: (texts) =>
      embedTexts(texts, {
        model: NOVELTY.model,
        dimensions: NOVELTY.dimensions,
        onUsage: (u) => onUsage(u, NOVELTY.model),
      }),
    same: async (a, b) =>
      (
        await callJson({
          model: MODELS.triage,
          effort: EFFORT.triage,
          system: loadPrompt(PROMPTS.forecastSame),
          user: `QUESTION A\n${a}\n\nQUESTION B\n${b}`,
          schema: Same,
          schemaName: 'same_question',
          onUsage: (u) => onUsage(u, MODELS.triage),
        })
      ).same,
  };
}

interface Weekly {
  id: number;
  weekEnd: string;
  content: unknown;
}

// The newest general weekly report, or the newest one that ends on `weekEnd`.
async function readWeekly(weekEnd?: string): Promise<Weekly | null> {
  const rows = await sql<{ id: number; week_end: string; content: unknown }[]>`
    SELECT id::int, week_end::text, content FROM weekly_digests
    WHERE topic IS NULL AND (${weekEnd ?? null}::text IS NULL OR week_end::text = ${weekEnd ?? null})
    ORDER BY week_end DESC, id DESC LIMIT 1`;
  return rows[0] ? { id: rows[0].id, weekEnd: rows[0].week_end, content: rows[0].content } : null;
}

// The storylines of a weekly that get questions: its own top, in its order, then the highest severity of the rest.
export function seedsOf(weekly: WeeklyContent, count: number): Seed[] {
  const all = weekly.sections.flatMap((s) => s.storylines);
  const top = weekly.top.flatMap((id) => all.filter((l) => l.id === id));
  const rest = all.filter((l) => !weekly.top.includes(l.id)).sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0));
  return [...top, ...rest].slice(0, count).map((l) => ({
    id: l.id,
    headline: l.headline,
    text: l.text,
    severity: l.severity,
    regions: l.regions,
    dates: l.dates,
  }));
}

// True when the newest general weekly has no run yet: the pipeline then starts one.
export async function forecastDue(): Promise<boolean> {
  const weekly = await readWeekly();
  if (!weekly) return false;
  const [run] = await sql`SELECT 1 FROM forecast_runs WHERE weekly_digest_id = ${weekly.id} LIMIT 1`;
  return !run;
}

const dedupText = (q: Pick<Question, 'title' | 'resolution'>) => `${q.title}\n${q.resolution}`;

// Stores one question. A question that passed the verifier and has no problem is first compared with the kept questions of the same origin
// whose deadline has not passed; if one asks the same thing, this one is stored as its duplicate and not kept. Returns whether it was kept,
// or null when a question with the very same text was already stored (nothing is added then).
async function store(
  q: Question,
  runId: number,
  headline: string,
  today: string,
  deps: JobDeps,
): Promise<boolean | null> {
  const passed = !!q.verdict && passes(q.verdict) && !q.problems.length;
  let vector: number[] | null = null;
  let duplicateOf: number | null = null;
  if (passed) {
    vector = (await deps.embed([dedupText(q)]))[0] ?? null;
    if (vector) {
      const near = await sql<{ id: number; title: string; resolution: string; similarity: number }[]>`
        SELECT id::int, title, resolution, (1 - (embedding <=> ${JSON.stringify(vector)}::vector))::float8 AS similarity
        FROM forecast_questions
        WHERE kept AND origin = ${q.origin} AND deadline >= ${today}::date AND embedding IS NOT NULL
        ORDER BY embedding <=> ${JSON.stringify(vector)}::vector LIMIT ${FORECAST_JOB.duplicateCandidates}`;
      for (const n of near) {
        if (n.similarity < FORECAST_JOB.duplicateSimilarity) break;
        if (await deps.same(dedupText(n), dedupText(q))) {
          duplicateOf = n.id;
          break;
        }
      }
    }
  }
  const kept = passed && duplicateOf === null;
  const rows = await sql`
    INSERT INTO forecast_questions (run_id, storyline_id, storyline_headline, origin, draft, title, background, window_start, deadline,
      resolution, sources, used, problems, verdict, kept, duplicate_of, text_hash, embedding)
    VALUES (${runId}, ${q.storyline}, ${headline}, ${q.origin}, ${q.draft ?? null}, ${q.title}, ${q.background}, ${q.start}, ${q.deadline},
      ${q.resolution}, ${JSON.stringify(q.sources)}::jsonb, ${JSON.stringify(q.used)}::jsonb, ${JSON.stringify(q.problems)}::jsonb, ${q.verdict ? JSON.stringify(q.verdict) : null}::jsonb,
      ${kept}, ${duplicateOf}, ${q.hash}, ${vector ? JSON.stringify(vector) : null}::vector)
    ON CONFLICT (text_hash) DO NOTHING RETURNING id`;
  return rows.length ? kept : null;
}

export type ForecastOutcome =
  | {
      status: 'done';
      runId: number;
      weekEnd: string;
      storylines: number;
      questions: number;
      kept: number;
      costUsd: number;
    }
  | { status: 'nothing' | 'busy' | 'over-budget' }
  | { status: 'failed'; error: string };

// Writes the questions of one weekly report: the newest general one, or the one that ends on `weekEnd`. A weekly that already has a run
// is left alone unless `again`. A deadline that is not valid for the table (not after the start) is one of the question's problems
// already, but the table refuses it: such a question is counted as failed and the run goes on.
export async function forecastOnce(
  owner: string,
  opts: {
    now?: Date;
    dailyCapUsd?: number;
    weekEnd?: string;
    again?: boolean;
    storylines?: number;
    log?: (m: string) => void;
    deps?: JobDeps;
  } = {},
): Promise<ForecastOutcome> {
  const log = opts.log ?? (() => {});
  if (await overBudget(opts.dailyCapUsd)) return { status: 'over-budget' };
  if (!(await takeLease(LEASE_NAME, owner, FORECAST_JOB.leaseSeconds))) return { status: 'busy' };
  let runId: number | undefined;
  let costUsd = 0;
  try {
    const weekly = await readWeekly(opts.weekEnd);
    if (!weekly) return { status: 'nothing' };
    if (!opts.again) {
      const [run] = await sql`SELECT 1 FROM forecast_runs WHERE weekly_digest_id = ${weekly.id} LIMIT 1`;
      if (run) return { status: 'nothing' };
    }
    const content = WeeklyContent.parse(weekly.content);
    const seeds = seedsOf(content, opts.storylines ?? FORECAST_JOB.storylines);
    const newest = await readWeekly();
    const deps =
      opts.deps ??
      realDeps(async (u, model) => {
        costUsd += u.costUsd;
        await recordSpend('forecast', model)(u);
      });
    const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
    const [run] = await sql<{ id: number }[]>`
      INSERT INTO forecast_runs (weekly_digest_id, backfilled, model)
      VALUES (${weekly.id}, ${newest?.id !== weekly.id}, ${deps.model}) RETURNING id::int`;
    runId = run!.id;

    let questions = 0;
    let kept = 0;
    for (const seed of seeds) {
      log(`forecast ${weekly.weekEnd}: ${seed.id} · ${seed.headline}`);
      const result = await forStoryline(seed, { ...deps.agents, today, log });
      for (const q of result.questions) {
        try {
          const k = await store(q, runId, seed.headline, today, deps);
          if (k === null) continue;
          questions++;
          if (k && q.origin === 'pipeline') kept++;
        } catch (e) {
          log(`  not stored (${(e as Error).message}): ${q.title}`);
        }
      }
    }
    await sql`
      UPDATE forecast_runs SET status = 'done', storylines = ${seeds.length}, questions = ${questions}, kept = ${kept},
        cost_usd = ${costUsd.toFixed(6)}, finished_at = now() WHERE id = ${runId}`;
    log(
      `forecast ${weekly.weekEnd}: ${seeds.length} storylines, ${questions} questions stored, ${kept} kept, $${costUsd.toFixed(3)}`,
    );
    return { status: 'done', runId, weekEnd: weekly.weekEnd, storylines: seeds.length, questions, kept, costUsd };
  } catch (e) {
    const error = (e as Error).message;
    if (runId !== undefined)
      await sql`
        UPDATE forecast_runs SET status = 'failed', error = ${error}, cost_usd = ${costUsd.toFixed(6)}, finished_at = now()
        WHERE id = ${runId}`;
    return { status: 'failed', error };
  } finally {
    await dropLease(LEASE_NAME, owner);
  }
}
