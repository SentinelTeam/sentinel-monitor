// 4chan collector. Two loops in one process, because 4chan allows one request a second for the whole API and the two loops share
// the one limiter (two services would each have their own and send twice as many):
//   archive pass, every 30 minutes: the threads 4chan archived since the last time, each read once, whole (collect.ts). Forward only.
//   live tier, every 2.5 minutes: the threads that are alive and have posts we do not have, read again and stored (live.ts).
// Long-running: it loops until stopped; a failed step retries after a short wait. A step in progress stops before its next thread
// (a step can take minutes), and every thread already read is saved: the ones not read are found again by the next start.
// Run: pnpm collect:chan
import { client as sql } from '../../store/db';
import { errorText, exitIfHung } from '../_shared/util';
import { createClient } from './client';
import { archivePass } from './collect';
import { CHAN_CONFIG } from './config';
import { liveCycle } from './live';
import { createLimiter } from './ratelimit';
import { dbStore } from './store';

const chan = createClient({ limiter: createLimiter(CHAN_CONFIG.minGapMs) });
const archiveModified = new Map<string, string | null>(); // per board; lost on a restart, which only costs one list per board
const catalogModified = new Map<string, string | null>();

let stopping = false;
const wakers = new Set<() => void>();
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      wakers.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    wakers.add(wake);
  });
const stop = () => {
  console.log('Stopping');
  stopping = true;
  for (const wake of [...wakers]) wake();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(0);

async function archiveStep(): Promise<void> {
  const started = Date.now();
  const s = await archivePass({
    client: chan,
    store: dbStore,
    now: () => new Date(),
    lastModified: archiveModified,
    log: (l) => console.log(l),
    shouldStop: () => stopping,
  });
  console.log(
    `${new Date().toISOString()} archive: ${s.boards} boards · ${s.baselined} skipped as history · ${s.fetched} threads read (${s.posts} posts) · ${s.gone} gone · ${s.errors} errors · ${s.deferred} waiting${
      s.failedBoards.length ? ` · FAILED: ${[...new Set(s.failedBoards)].join(', ')}` : ''
    } · ${seconds(started)}s`,
  );
  if (s.failedBoards.length >= s.boards) throw new Error('every board failed');
}

// A cycle that read nothing is not printed, except once every few minutes, so that a quiet service does not look hung.
let lastLiveLine = 0;
async function liveStep(): Promise<void> {
  const started = Date.now();
  const s = await liveCycle({
    client: chan,
    store: dbStore,
    now: () => new Date(),
    lastModified: catalogModified,
    log: (l) => console.log(l),
    shouldStop: () => stopping,
  });
  const quiet = s.fetched === 0 && s.errors === 0 && s.failedBoards.length === 0 && s.deferred === 0;
  if (!quiet || Date.now() - lastLiveLine > CHAN_CONFIG.liveHeartbeatMinutes * 60_000) {
    lastLiveLine = Date.now();
    console.log(
      `${new Date().toISOString()} live: ${s.threads} threads on ${s.boards - s.unchangedBoards}/${s.boards} boards · ${s.fetched} read (${s.posts} new posts) · ${s.gone} gone · ${s.errors} errors · ${s.deferred} waiting${
        s.failedBoards.length ? ` · FAILED: ${[...new Set(s.failedBoards)].join(', ')}` : ''
      } · ${seconds(started)}s`,
    );
  }
  if (s.failedBoards.length >= s.boards) throw new Error('every board failed');
}

// One loop: a step, then a wait until `everyMs` after it started (or `retryMs` after a failure), under a watchdog.
async function loop(
  label: string,
  step: () => Promise<void>,
  everyMs: number,
  retryMs: number,
  hungAfterMinutes: number,
): Promise<void> {
  while (!stopping) {
    const started = Date.now();
    let waitMs = Math.max(0, everyMs - 0);
    const disarm = exitIfHung(`A 4chan ${label} step`, hungAfterMinutes);
    try {
      await step();
      waitMs = Math.max(1_000, everyMs - (Date.now() - started));
    } catch (e) {
      console.error(`4chan ${label} step failed:`, errorText(e));
      waitMs = retryMs;
    } finally {
      disarm();
    }
    if (!stopping) await sleep(waitMs);
  }
}

console.log(
  `4chan collector: /${CHAN_CONFIG.boards.join('/, /')}/ · archive pass every ${CHAN_CONFIG.archivePollMinutes} min (forward only), live tier every ${CHAN_CONFIG.liveCycleSeconds} s`,
);
try {
  await Promise.all([
    loop(
      'archive',
      archiveStep,
      CHAN_CONFIG.archivePollMinutes * 60_000,
      CHAN_CONFIG.retryMinutes * 60_000,
      CHAN_CONFIG.hungAfterMinutes,
    ),
    loop('live', liveStep, CHAN_CONFIG.liveCycleSeconds * 1000, 60_000, CHAN_CONFIG.liveHungAfterMinutes),
  ]);
} finally {
  await sql.end();
}
