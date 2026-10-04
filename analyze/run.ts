// One analysis run: everything collected since the last run → labels → stories → summaries.
// Run: pnpm analyze [-- --since 60] [-- --max-items 2000] [-- --max-cost 5] [-- --dry-run]
//   --since N      minutes to look back when there is no previous run (default 60)
//   --max-items N  items per run (default 2000); the rest waits for the next run
//   --max-cost N   USD; stops sending LLM calls once the run has spent this much (default 5)
//   --dry-run      read and apply the rules only: no LLM calls, nothing written
//   --kinds a,b    only these item kinds (news_article, reddit_post, reddit_comment, tweet); implies --test
//   --test         record as pipeline 'analysis-test', so real runs don't continue from it
// Daily budget: ANALYSIS_DAILY_CAP_USD (default 20). Each run is capped at what is left of today's
// budget (UTC); when it is spent, runs are skipped until midnight UTC.
// Exit code 3 = the run hit --max-items, more items are waiting: start the next run right away.
import { client as sql } from '../store/db';
import type { ItemKind } from './items';
import { runAnalysis } from './pipeline';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : undefined;
};
const kindsArg = process.argv.indexOf('--kinds');
const kinds = kindsArg > 0 ? new Set(process.argv[kindsArg + 1]!.split(',') as ItemKind[]) : null;

const started = Date.now();
const log = (msg: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s] ${msg}`);

try {
  const outcome = await runAnalysis({
    sinceMinutes: arg('since') ?? 60,
    maxItems: arg('max-items') ?? 2000,
    maxCostUsd: arg('max-cost') ?? 5,
    dailyCapUsd: Number(process.env.ANALYSIS_DAILY_CAP_USD ?? 20),
    kinds,
    pipeline: kinds || process.argv.includes('--test') ? 'analysis-test' : 'analysis',
    dryRun: process.argv.includes('--dry-run'),
    log,
  });
  if (outcome.status === 'failed') process.exitCode = 1;
  else if (outcome.status === 'done' && outcome.moreWaiting) process.exitCode = 3; // more items waiting
} finally {
  await sql.end();
}
