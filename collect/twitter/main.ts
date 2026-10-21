// Twitter collector: interchangeable workers take due accounts from twitter_accounts until stopped.
// Run: pnpm collect:twitter [-- --workers 4] [-- --minutes 5]
import { client } from '../../store/db';
import { TwitterClient } from './client';
import { pollTimeline } from './jobs/timeline';
import { adaptInterval, claimJob, recordFailure, reschedule, secondsUntilNextJob, type Claimed } from './scheduler';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : undefined;
};
// Requests go out one at a time on the single key; extra workers only overlap database work with them.
const WORKERS = arg('workers') ?? 4;
const RUN_MINUTES = arg('minutes'); // stop after this long; for test runs

const api = TwitterClient.fromEnv();
const stats = { jobs: 0, failed: 0, requests: 0, tweets: 0, entries: 0, skipped: 0 };
let running = true;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fmt = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1)}h` : `${Math.round(s / 60)}m`);

async function runJob(job: Claimed): Promise<void> {
  const tag = `[t${job.tier}] @${job.username}`.padEnd(30);
  try {
    const result = await pollTimeline(api, job, new Date());
    const next = adaptInterval(job.intervalSeconds, job.tier, result);
    await reschedule(job, next, result);
    stats.jobs++;
    stats.requests += result.requests;
    stats.tweets += result.newItems;
    stats.entries += result.entries ?? 0;
    stats.skipped += result.skipped ?? 0;
    const change = next === job.intervalSeconds ? '' : ` (was ${fmt(job.intervalSeconds)})`;
    console.log(
      `${tag} ${String(result.newItems).padStart(3)} new · ${result.detail}${result.truncated ? ' · TRUNCATED' : ''} · next in ${fmt(next)}${change}`,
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

console.log(`Twitter collector: ${WORKERS} workers${RUN_MINUTES ? `, stopping after ${RUN_MINUTES} min` : ''}`);
const started = Date.now();
const summary = setInterval(() => {
  const mins = (Date.now() - started) / 60_000;
  // A quarter or more of the entries skipped is not normal (a stranger's reply now and then is): say it loudly.
  const skippedNote = stats.skipped
    ? ` · ${stats.skipped} of ${stats.entries} entries skipped${stats.entries >= 20 && stats.skipped / stats.entries >= 0.25 ? ' !!! CHECK: the API may have changed what it sends' : ''}`
    : '';
  console.log(
    `── ${mins.toFixed(1)} min · ${stats.jobs} polls (${stats.failed} failed) · ${stats.requests} requests · +${stats.tweets} tweets${skippedNote} · ${api.status()}`,
  );
}, 60_000);

const stop = () => {
  if (!running) return;
  running = false;
  console.log('Stopping: finishing the polls in progress…');
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
if (RUN_MINUTES) setTimeout(stop, RUN_MINUTES * 60_000);

await Promise.all(Array.from({ length: WORKERS }, worker));
clearInterval(summary);
console.log(
  `Stopped · ${stats.jobs} polls (${stats.failed} failed) · ${stats.requests} requests · +${stats.tweets} tweets · ${api.status()}`,
);
await client.end();
