// Analysis: everything collected since the last run → labels → stories → summaries.
// Long-running: a run every 15 minutes, and the next one right away while items are waiting. A run in progress
// finishes before the container stops. With --dry-run, --test or --kinds it runs once and exits.
// Run: pnpm analyze [-- --since 60] [-- --max-items 2000] [-- --max-cost 5] [-- --dry-run]
//   --since N      minutes to look back when there is no previous run (default 60)
//   --max-items N  items per run (default 2000); the rest waits for the next run
//   --max-cost N   USD; stops sending LLM calls once the run has spent this much (default 5)
//   --dry-run      read and apply the rules only: no LLM calls, nothing written
//   --kinds a,b    only these item kinds (news_article, reddit_post, reddit_comment, tweet); implies --test
//   --test         record as pipeline 'analysis-test', so real runs don't continue from it
// Daily budget: ANALYSIS_DAILY_CAP_USD (default 20). Each run is capped at what is left of today's
// budget (UTC); when it is spent, runs are skipped until midnight UTC.
import { client as sql } from '../store/db';
import type { ItemKind } from './items';
import { runAnalysis } from './pipeline';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : undefined;
};
const kindsArg = process.argv.indexOf('--kinds');
const kinds = kindsArg > 0 ? new Set(process.argv[kindsArg + 1]!.split(',') as ItemKind[]) : null;

const INTERVAL_MINUTES = 15;
const RETRY_MINUTES = 5; // wait after a run that threw

async function once() {
  const started = Date.now();
  const log = (msg: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
  return runAnalysis({
    sinceMinutes: arg('since') ?? 60,
    maxItems: arg('max-items') ?? 2000,
    maxCostUsd: arg('max-cost') ?? 5,
    dailyCapUsd: Number(process.env.ANALYSIS_DAILY_CAP_USD ?? 20),
    kinds,
    pipeline: kinds || process.argv.includes('--test') ? 'analysis-test' : 'analysis',
    dryRun: process.argv.includes('--dry-run'),
    log,
  });
}

let stopping = false;
let wake: (() => void) | undefined;
const sleep = (minutes: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, minutes * 60_000);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
const stop = () => {
  console.log('Stopping');
  stopping = true;
  wake?.();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

const oneShot = kinds || process.argv.includes('--dry-run') || process.argv.includes('--test');
try {
  if (oneShot) {
    if ((await once()).status === 'failed') process.exitCode = 1;
  } else {
    while (!stopping) {
      let wait = INTERVAL_MINUTES;
      try {
        const outcome = await once();
        if (outcome.status === 'done' && outcome.moreWaiting) continue; // more items waiting: run again now
      } catch (e) {
        console.error('Analysis run failed:', (e as Error).message);
        wait = RETRY_MINUTES;
      }
      if (!stopping) await sleep(wait);
    }
  }
} finally {
  await sql.end();
}
