// Reddit collector: interchangeable workers take due jobs from reddit_subreddits until stopped.
// Run: pnpm collect:reddit [-- --workers 6] [-- --minutes 5]
import { client } from '../../store/db';
import { loadKeys } from './client';
import { pollComments } from './jobs/comments';
import { pollPosts } from './jobs/posts';
import { KeyPool } from './pool';
import { adaptInterval, claimJob, recordFailure, reschedule, secondsUntilNextJob, type Claimed } from './scheduler';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : undefined;
};
const WORKERS = arg('workers') ?? 6;
const RUN_MINUTES = arg('minutes'); // stop after this long; for test runs

const pool = new KeyPool(loadKeys());
const stats = { jobs: 0, failed: 0, requests: 0, posts: 0, comments: 0 };
let running = true;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fmt = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1)}h` : `${Math.round(s / 60)}m`);

async function runJob(job: Claimed): Promise<void> {
  const tag = `[${job.kind.padEnd(8)}] r/${job.name}`.padEnd(40);
  try {
    const result =
      job.kind === 'posts' ? await pollPosts(pool, job, new Date()) : await pollComments(pool, job, new Date());
    const next = adaptInterval(job.intervalSeconds, job.tier, result);
    await reschedule(job, next);
    stats.jobs++;
    stats.requests += result.requests;
    stats[job.kind] += result.newItems;
    const change = next === job.intervalSeconds ? '' : ` (was ${fmt(job.intervalSeconds)})`;
    console.log(
      `${tag} ${String(result.newItems).padStart(4)} new · ${result.detail}${result.truncated ? ' · TRUNCATED' : ''} · next in ${fmt(next)}${change}`,
    );
  } catch (e) {
    stats.failed++;
    console.log(`${tag} FAILED · ${await recordFailure(job, e)}`);
  }
}

async function worker(): Promise<void> {
  while (running) {
    let job: Claimed | null = null;
    try {
      job = await claimJob();
    } catch (e) {
      console.error('[worker] could not claim a job:', (e as Error).message);
      await sleep(10_000);
      continue;
    }
    if (job) {
      await runJob(job);
      continue;
    }
    const wait = await secondsUntilNextJob().catch(() => null);
    await sleep(Math.min(Math.max(wait ?? 15, 1), 15) * 1000);
  }
}

console.log(
  `Reddit collector: ${WORKERS} workers, ${pool.size} keys${RUN_MINUTES ? `, stopping after ${RUN_MINUTES} min` : ''}`,
);
const started = Date.now();
const summary = setInterval(() => {
  const mins = (Date.now() - started) / 60_000;
  console.log(
    `── ${mins.toFixed(1)} min · ${stats.jobs} jobs (${stats.failed} failed) · ${stats.requests} requests · +${stats.posts} posts · +${stats.comments} comments · ${pool.status()}`,
  );
}, 60_000);

const stop = () => {
  if (!running) return;
  running = false;
  console.log('Stopping: finishing the jobs in progress…');
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
if (RUN_MINUTES) setTimeout(stop, RUN_MINUTES * 60_000);

await Promise.all(Array.from({ length: WORKERS }, worker));
clearInterval(summary);
console.log(
  `Stopped · ${stats.jobs} jobs (${stats.failed} failed) · ${stats.requests} requests · +${stats.posts} posts · +${stats.comments} comments`,
);
await client.end();
