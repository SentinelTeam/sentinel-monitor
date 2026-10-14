// 4chan collector, archive pass: every 30 minutes, find the threads the boards have archived since the last time, read each
// one once, whole, and store its posts in chan_posts. Forward only: on the first sight of a board its archive list is history
// and is skipped (written down as `baseline` in chan_threads). Long-running: it loops until stopped; a failed pass retries after
// a short wait; a pass in progress finishes first.
// Run: pnpm collect:chan
import { client as sql } from '../../store/db';
import { errorText, exitIfHung } from '../_shared/util';
import { createClient } from './client';
import { archivePass } from './collect';
import { CHAN_CONFIG } from './config';
import { createLimiter } from './ratelimit';
import { dbStore } from './store';

const chan = createClient({ limiter: createLimiter(CHAN_CONFIG.minGapMs) });
const lastModified = new Map<string, string | null>(); // per board; lost on a restart, which only costs one archive list per board

async function pass(): Promise<void> {
  const started = Date.now();
  const now = new Date();
  const s = await archivePass({ client: chan, store: dbStore, now: () => new Date(), lastModified, log: (line) => console.log(line) });
  console.log(
    `${now.toISOString()} ${s.boards} boards · ${s.baselined} skipped as history · ${s.fetched} threads read (${s.posts} posts) · ${s.gone} gone · ${s.errors} errors · ${s.deferred} waiting for the next pass${
      s.failedBoards.length ? ` · FAILED: ${[...new Set(s.failedBoards)].join(', ')}` : ''
    } · ${((Date.now() - started) / 1000).toFixed(0)}s`,
  );
  // Every board failing is a pass that did nothing: say it as an error, and wait the short time.
  if (s.failedBoards.length >= s.boards) throw new Error('every board failed');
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

console.log(`4chan collector: every ${CHAN_CONFIG.archivePollMinutes} min, the archived threads of /${CHAN_CONFIG.boards.join('/, /')}/, forward only`);
try {
  while (!stopping) {
    let wait = CHAN_CONFIG.archivePollMinutes;
    const disarm = exitIfHung('A 4chan pass', CHAN_CONFIG.hungAfterMinutes);
    try {
      await pass();
    } catch (e) {
      console.error('4chan pass failed:', errorText(e));
      wait = CHAN_CONFIG.retryMinutes;
    } finally {
      disarm();
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await sql.end();
}
