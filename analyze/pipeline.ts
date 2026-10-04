// One analysis run as a function: everything collected since the last run → labels → stories → summaries.
// analyze/run.ts is the command-line wrapper; tests call runAnalysis() directly.
import { client as sql } from '../store/db';
import { MODELS, PROMPTS } from './config';
import { attachedKeys, priorLabels, readItems, ruleOut, type ItemKind } from './items';
import { spend } from './lib/openrouter';
import { attach } from './stages/attach';
import { triage } from './stages/triage';
import { updateStories } from './stages/update';

export interface RunOptions {
  sinceMinutes: number; // look-back when there is no previous run (or always, for test runs)
  maxItems: number; // items per run; the rest waits for the next run
  maxCostUsd: number; // stop sending LLM calls once the run has spent this much
  dailyCapUsd: number; // real runs: today's budget (UTC)
  kinds?: Set<ItemKind> | null; // only these item kinds
  pipeline: 'analysis' | 'analysis-test'; // test runs don't move the real runs' window
  dryRun?: boolean; // read and apply the rules only: no LLM calls, nothing written
  log?: (msg: string) => void;
}

export type RunOutcome =
  | { status: 'skipped'; reason: string }
  | { status: 'dry-run'; read: number; kept: number; byKind: Record<string, number> }
  | { status: 'done' | 'failed'; runId: number; counts: Record<string, number>; costUsd: number; moreWaiting: boolean; error?: string };

export async function runAnalysis(opts: RunOptions): Promise<RunOutcome> {
  const log = opts.log ?? (() => {});
  const spentBefore = spend.usd;
  const callsBefore = spend.calls;
  const runCost = () => spend.usd - spentBefore;

  // What's left of today's budget (real runs only).
  let maxCost = opts.maxCostUsd;
  if (opts.pipeline === 'analysis') {
    const [today] = await sql<{ spent: string | null }[]>`
      SELECT sum(cost_usd)::text AS spent FROM runs
      WHERE pipeline = 'analysis' AND started_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`;
    const spentToday = Number(today?.spent ?? 0);
    maxCost = Math.min(maxCost, opts.dailyCapUsd - spentToday);
    if (maxCost <= 0.01) {
      const reason = `daily budget spent ($${spentToday.toFixed(2)} of $${opts.dailyCapUsd}); skipping until midnight UTC`;
      log(reason);
      return { status: 'skipped', reason };
    }
  }

  // The window starts where the last finished run ended.
  const [last] = await sql<{ window_end: string }[]>`
    SELECT window_end::text FROM runs WHERE pipeline = ${opts.pipeline} AND status = 'done' ORDER BY window_end DESC LIMIT 1`;
  const windowStart =
    last && opts.pipeline === 'analysis' ? new Date(last.window_end) : new Date(Date.now() - opts.sinceMinutes * 60_000);
  const now = new Date();

  const items = await readItems(windowStart, now, opts.maxItems, opts.kinds ?? null);
  // If we hit the item cap, this run ends at the last item it read; the next run continues from there.
  const moreWaiting = items.length === opts.maxItems;
  const windowEnd = moreWaiting ? items[items.length - 1]!.collectedAt : now;
  const seenOriginals = new Set<string>();
  const kept = items.filter((i) => !ruleOut(i, seenOriginals));
  const counts: Record<string, number> = { read: items.length, skipped_by_rules: items.length - kept.length };
  log(`window ${windowStart.toISOString()} → ${windowEnd.toISOString()} · ${items.length} items read, ${kept.length} after rules`);

  if (opts.dryRun) {
    const byKind = kept.reduce<Record<string, number>>((m, i) => ((m[i.kind] = (m[i.kind] ?? 0) + 1), m), {});
    log(`dry run, nothing sent or written · by kind: ${JSON.stringify(byKind)}`);
    return { status: 'dry-run', read: items.length, kept: kept.length, byKind };
  }

  const [run] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, models, prompt_versions, status)
    VALUES (${opts.pipeline}, ${windowStart.toISOString()}::timestamptz, ${windowEnd.toISOString()}::timestamptz,
            ${[MODELS.triage, MODELS.attach, MODELS.update]}, ${[PROMPTS.triage, PROMPTS.attach, PROMPTS.update]}, 'running')
    RETURNING id::int`;
  const runId = run!.id;
  log(`run ${runId} (${opts.pipeline}) started · triage ${MODELS.triage} · attach ${MODELS.attach} · update ${MODELS.update} · cost cap $${maxCost}`);

  const finish = async (status: 'done' | 'failed', error?: string) => {
    counts.llm_calls = spend.calls - callsBefore;
    await sql`
      UPDATE runs SET status = ${status}, cost_usd = ${runCost().toFixed(4)}, counts = ${JSON.stringify(counts)}::jsonb,
                      error = ${error ?? null}, finished_at = now()
      WHERE id = ${runId}`;
  };
  const budget = spentBefore + maxCost; // the stages compare against the process-wide total

  try {
    // Reuse what an earlier (failed) run already did on these items.
    const prior = await priorLabels(kept);
    const inStory = await attachedKeys(kept);

    const t = await triage(kept.filter((i) => !prior.has(i.key)), runId, budget);
    const labels = new Map([...prior, ...t.labels]);
    const relevant = [...labels.values()].filter((l) => l.relevant).length;
    Object.assign(counts, { triaged: t.labels.size, labels_reused: prior.size, triage_calls: t.calls, unlabeled: t.unlabeled, relevant });
    log(`triage: ${t.labels.size} labeled in ${t.calls} calls (${prior.size} reused) · ${relevant} relevant · ${t.unlabeled} unlabeled · $${runCost().toFixed(3)}`);

    const a = await attach(kept.filter((i) => !inStory.has(i.key)), labels, runId, budget);
    counts.already_in_story = inStory.size;
    const created = [...a.touched.values()].filter((x) => x.isNew).length;
    Object.assign(counts, { attach_calls: a.calls, stories_new: created, stories_moved: a.touched.size - created, unassigned: a.unassigned });
    log(`attach: ${a.touched.size} stories touched (${created} new, ${a.touched.size - created} moved) in ${a.calls} calls · ${a.unassigned} unassigned · $${runCost().toFixed(3)}`);

    const u = await updateStories(a.touched, runId, budget);
    Object.assign(counts, { stories_updated: u.updated, update_calls: u.calls, update_failed: u.failed, items_removed: u.removed, stories_deleted: u.deleted });
    log(`update: ${u.updated} stories rewritten in ${u.calls} calls · ${u.removed} unrelated items removed · ${u.deleted} empty stories deleted · ${u.failed} failed · $${runCost().toFixed(3)}`);

    if (runCost() >= maxCost) counts.stopped_by_cost_cap = 1;
    await finish('done');
    log(`run ${runId} done · ${spend.calls - callsBefore} LLM calls · $${runCost().toFixed(3)}`);
    return { status: 'done', runId, counts, costUsd: runCost(), moreWaiting };
  } catch (e) {
    const error = (e as Error).message;
    await finish('failed', error);
    log(`run ${runId} FAILED: ${error}`);
    return { status: 'failed', runId, counts, costUsd: runCost(), moreWaiting, error };
  }
}
