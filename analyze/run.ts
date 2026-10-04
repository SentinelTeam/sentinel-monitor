// One analysis run: everything collected since the last run → labels → stories → summaries.
// Run: pnpm analyze [-- --since 60] [-- --max-items 2000] [-- --max-cost 5] [-- --dry-run]
//   --since N      minutes to look back when there is no previous run (default 60)
//   --max-items N  items per run (default 2000); the rest waits for the next run
//   --max-cost N   USD; stops sending LLM calls once the run has spent this much (default 5)
//   --dry-run      read and apply the rules only: no LLM calls, nothing written
//   --kinds a,b    only these item kinds (news_article, reddit_post, reddit_comment); implies --test
//   --test         record as pipeline 'analysis-test', so real runs don't continue from it
import { client as sql } from '../store/db';
import { MODELS, PROMPTS } from './config';
import { readItems, ruleOut } from './items';
import { spend } from './lib/openrouter';
import { attach } from './stages/attach';
import { triage } from './stages/triage';
import { updateStories } from './stages/update';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : undefined;
};
const SINCE_MINUTES = arg('since') ?? 60;
const MAX_ITEMS = arg('max-items') ?? 2000;
const MAX_COST = arg('max-cost') ?? 5;
const DRY_RUN = process.argv.includes('--dry-run');
const kindsArg = process.argv.indexOf('--kinds');
const KINDS = kindsArg > 0 ? new Set(process.argv[kindsArg + 1]!.split(',')) : null;
const PIPELINE = KINDS || process.argv.includes('--test') ? 'analysis-test' : 'analysis';

const started = Date.now();
const log = (msg: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s] ${msg}`);

// The window starts where the last finished run ended.
const [last] = await sql<{ window_end: string }[]>`
  SELECT window_end::text FROM runs WHERE pipeline = ${PIPELINE} AND status = 'done' ORDER BY window_end DESC LIMIT 1`;
const windowStart = last && PIPELINE === 'analysis' ? new Date(last.window_end) : new Date(Date.now() - SINCE_MINUTES * 60_000);
const now = new Date();

const items = await readItems(windowStart, now, MAX_ITEMS, KINDS);
// If we hit the item cap, this run ends at the last item it read; the next run continues from there.
const windowEnd = items.length === MAX_ITEMS ? items[items.length - 1]!.collectedAt : now;
const kept = items.filter((i) => !ruleOut(i));
const counts: Record<string, number> = { read: items.length, skipped_by_rules: items.length - kept.length };
log(`window ${windowStart.toISOString()} → ${windowEnd.toISOString()} · ${items.length} items read, ${kept.length} after rules`);

if (DRY_RUN) {
  const byKind = kept.reduce<Record<string, number>>((m, i) => ((m[i.kind] = (m[i.kind] ?? 0) + 1), m), {});
  log(`dry run, nothing sent or written · by kind: ${JSON.stringify(byKind)}`);
  await sql.end();
  process.exit(0);
}

const [run] = await sql<{ id: number }[]>`
  INSERT INTO runs (pipeline, window_start, window_end, models, prompt_versions, status)
  VALUES (${PIPELINE}, ${windowStart.toISOString()}::timestamptz, ${windowEnd.toISOString()}::timestamptz,
          ${[MODELS.triage, MODELS.attach, MODELS.update]}, ${[PROMPTS.triage, PROMPTS.attach, PROMPTS.update]}, 'running')
  RETURNING id::int`;
const runId = run!.id;
log(`run ${runId} (${PIPELINE}) started · triage ${MODELS.triage} · attach ${MODELS.attach} · update ${MODELS.update} · cost cap $${MAX_COST}`);

const finish = async (status: 'done' | 'failed', error?: string) => {
  counts.llm_calls = spend.calls;
  await sql`
    UPDATE runs SET status = ${status}, cost_usd = ${spend.usd.toFixed(4)}, counts = ${JSON.stringify(counts)}::jsonb,
                    error = ${error ?? null}, finished_at = now()
    WHERE id = ${runId}`;
};

try {
  const t = await triage(kept, runId, MAX_COST);
  const relevant = [...t.labels.values()].filter((l) => l.relevant).length;
  Object.assign(counts, { triaged: t.labels.size, triage_calls: t.calls, unlabeled: t.unlabeled, relevant });
  log(`triage: ${t.labels.size} labeled in ${t.calls} calls · ${relevant} relevant · ${t.unlabeled} unlabeled · $${spend.usd.toFixed(3)}`);

  const a = await attach(kept, t.labels, runId, MAX_COST);
  const created = [...a.touched.values()].filter((x) => x.isNew).length;
  Object.assign(counts, { attach_calls: a.calls, stories_new: created, stories_moved: a.touched.size - created, unassigned: a.unassigned });
  log(`attach: ${a.touched.size} stories touched (${created} new, ${a.touched.size - created} moved) in ${a.calls} calls · ${a.unassigned} unassigned · $${spend.usd.toFixed(3)}`);

  const u = await updateStories(a.touched, runId, MAX_COST);
  Object.assign(counts, { stories_updated: u.updated, update_calls: u.calls, update_failed: u.failed });
  log(`update: ${u.updated} stories rewritten in ${u.calls} calls · ${u.failed} failed · $${spend.usd.toFixed(3)}`);

  if (spend.usd >= MAX_COST) counts.stopped_by_cost_cap = 1;
  await finish('done');
  log(`run ${runId} done · ${spend.calls} LLM calls · ${spend.inputTokens} in / ${spend.outputTokens} out tokens · $${spend.usd.toFixed(3)}`);
} catch (e) {
  await finish('failed', (e as Error).message);
  log(`run ${runId} FAILED: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
