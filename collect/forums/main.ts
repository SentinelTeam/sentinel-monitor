// Forums collector: every 30 minutes, the posts and comments of the last 48 hours of LessWrong (with the Alignment Forum, which is
// part of it) and the EA Forum. Long-running: it loops until stopped; a failed run retries after a short wait; a run in progress
// finishes first.
// Run: pnpm collect:forums
import { client } from '../../store/db';
import { FORUMS, FORUMS_CONFIG } from './config';
import { collectForum, netSource } from './collect';
import { dbStore } from './store';

async function collectOnce(): Promise<boolean> {
  let ok = true;
  // One forum failing does not stop the other: its error is logged and the whole run is retried soon.
  for (const forum of FORUMS) {
    const started = Date.now();
    try {
      const r = await collectForum(forum, netSource, dbStore, new Date());
      console.log(
        `${new Date().toISOString()} ${forum.origin}: ${r.posts} new posts · ${r.comments} new comments · ${r.skipped} comments skipped · ${((Date.now() - started) / 1000).toFixed(1)}s`,
      );
    } catch (e) {
      ok = false;
      console.error(`${forum.origin} run failed:`, (e as Error).message);
    }
  }
  return ok;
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

console.log(
  `Forums collector: ${FORUMS.map((f) => f.origin).join(', ')}, every ${FORUMS_CONFIG.pollMinutes} min, the last ${FORUMS_CONFIG.lookbackHours} h`,
);
try {
  while (!stopping) {
    const ok = await collectOnce();
    if (!stopping) await sleep(ok ? FORUMS_CONFIG.pollMinutes : FORUMS_CONFIG.retryMinutes);
  }
} finally {
  await client.end();
}
