// Resolving the questions whose deadline has passed (GitHub issue 35): this file chooses them, has resolve.ts settle each one, and
// stores the outcome in question_resolutions, where a row is never edited. Experimental: nobody has yet measured how often the
// resolver is right. What it spends is recorded as its own (llm_spend, stage 'resolve').
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, NOVELTY, PROMPTS, RESEARCH } from '../config';
import { loadPrompt } from '../items';
import { callTools } from '../lib/openrouter';
import { overBudget, recordSpend } from '../lib/spend';
import { newEvidence, researchTools } from '../research/tools';
import type { Turn } from './questions';
import { type Resolved, type ToResolve, RESOLVE, openPageTool, resolveQuestion } from './resolve';

export const RESOLVE_DUE = {
  perRun: 10, // questions one run of the command settles at most
  // Questions settled at a time. Each is three readers that search the database: ten at once made 12 of 30 readers fail on timeouts.
  parallel: 3,
};
const TOOLS = ['search_items', 'web_search', 'read_item']; // of the research tools; open_page is added to them

// Settles one question and says what it cost. Replaceable, so a test needs no model.
export type Resolver = (q: ToResolve) => Promise<{ resolved: Resolved; costUsd: number }>;

// The real resolver: the readers on the research model, the decider on a stronger one from another lab, each call written to the ledger.
export const realResolver =
  (log?: (m: string) => void): Resolver =>
  async (q) => {
    let costUsd = 0;
    const spend = (model: string) => {
      const record = recordSpend('resolve', model);
      return async (u: Parameters<typeof record>[0]) => {
        costUsd += u.costUsd;
        await record(u);
      };
    };
    const turnOf = (model: string, effort: (typeof EFFORT)['research']) => {
      const onUsage = spend(model);
      const turn: Turn = (o) => callTools({ ...o, model, effort, onUsage });
      return turn;
    };
    const resolved = await resolveQuestion(q, {
      today: new Date().toISOString().slice(0, 10),
      log,
      prompts: {
        reader: loadPrompt(PROMPTS.forecastResolve),
        second: loadPrompt(PROMPTS.forecastResolveB),
        decide: loadPrompt(PROMPTS.forecastResolveDecide),
      },
      reader: turnOf(MODELS.research, EFFORT.research),
      decider: turnOf(RESOLVE.decider, 'medium'),
      makeTools: () => [
        ...researchTools({
          evidence: newEvidence(),
          days: RESEARCH.maxDays,
          onUsage: (u, what) => spend(what === 'embedding' ? NOVELTY.model : 'web-search')(u),
        }).filter((t) => TOOLS.includes(t.name)),
        openPageTool(),
      ],
    });
    return { resolved, costUsd };
  };

export type DueOutcome =
  | {
      status: 'done';
      due: number;
      stored: number;
      failed: number;
      yes: number;
      no: number;
      cantTell: number;
      costUsd: number;
    }
  | { status: 'nothing' } // no question is past its deadline and without a resolution
  | { status: 'over-budget' };

// Resolve the kept questions whose deadline day is over (UTC) and that have no resolution yet: the oldest deadlines first, at most
// RESOLVE_DUE.perRun of them. Never the questions of a backfilled run: those are a sample to look at, not to score.
// A question whose decider failed is not stored, so the next run tries it again.
export async function resolveDueOnce(
  opts: { resolver?: Resolver; dailyCapUsd?: number; now?: Date; max?: number; log?: (m: string) => void } = {},
): Promise<DueOutcome> {
  const resolver = opts.resolver ?? realResolver(opts.log);
  const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
  if (await overBudget(opts.dailyCapUsd)) return { status: 'over-budget' };

  type Row = ToResolve & { id: number };
  const due = await sql<Row[]>`
    SELECT q.id::int, q.title, q.window_start::text AS start, q.deadline::text, q.resolution, q.sources
    FROM forecast_questions q JOIN forecast_runs r ON r.id = q.run_id
    WHERE q.kept AND NOT r.backfilled AND q.deadline < ${today}::date
      AND NOT EXISTS (SELECT 1 FROM question_resolutions x WHERE x.question_id = q.id)
    ORDER BY q.deadline, q.id
    LIMIT ${opts.max ?? RESOLVE_DUE.perRun}`;
  if (!due.length) return { status: 'nothing' };
  opts.log?.(`${due.length} questions past their deadline · readers ${MODELS.research} · decider ${RESOLVE.decider}`);

  const out = { stored: 0, yes: 0, no: 0, cantTell: 0, costUsd: 0 };
  const one = async ({ id, ...q }: Row) => {
    // The budget is looked at before every question: one run can cost several dollars.
    if (await overBudget(opts.dailyCapUsd))
      return opts.log?.(`  question ${id}: left for later, today's budget is used up`);
    try {
      const { resolved, costUsd } = await resolver(q);
      out.costUsd += costUsd;
      if (resolved.decision && 'error' in resolved.decision)
        return opts.log?.(
          `  question ${id}: not stored, the decider failed (${resolved.decision.error.slice(0, 160)})`,
        );
      const rows = await sql`
        INSERT INTO question_resolutions (question_id, outcome, agreed, readings, decision, reader_model, decider_model, cost_usd)
        VALUES (${id}, ${resolved.outcome}, ${resolved.agreed}, ${JSON.stringify(resolved.readings)}::jsonb,
          ${resolved.decision ? JSON.stringify(resolved.decision) : null}::jsonb, ${MODELS.research},
          ${resolved.decision ? RESOLVE.decider : null}, ${costUsd.toFixed(6)})
        ON CONFLICT DO NOTHING RETURNING id`;
      out.stored += rows.length;
      out[resolved.outcome === 'cant_tell' ? 'cantTell' : resolved.outcome] += rows.length;
      opts.log?.(
        `  question ${id}: ${resolved.outcome}${resolved.agreed ? '' : ' (the readers did not agree)'}  ${q.title.slice(0, 80)}`,
      );
    } catch (e) {
      opts.log?.(`  question ${id}: failed (${(e as Error).message.slice(0, 200)})`);
    }
  };
  const waiting = [...due];
  await Promise.all(
    Array.from({ length: RESOLVE_DUE.parallel }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) await one(next);
    }),
  );
  return { status: 'done', due: due.length, failed: due.length - out.stored, ...out };
}
