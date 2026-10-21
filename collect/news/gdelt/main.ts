// GDELT collector: every 15 minutes, download the newest GKG file and store the high-casualty articles.
// Long-running, like usul's: it loops until stopped; a failed run retries after a short wait; a run in progress
// finishes before the container stops.
// Run: pnpm collect:gdelt
import { client } from '../../../store/db';
import { save } from '../_shared/save';
import { GDELT_CONFIG } from './config';
import { fetchGkg } from './fetch';
import { isFresh, isGoodHost, parseGkg, toArticle } from './transform';

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const nodes = parseGkg(await fetchGkg());
  const kept = nodes.filter((n) => isFresh(n.date, fetchedAt) && isGoodHost(n.link));
  const added = await save(kept.map((n) => toArticle(n, fetchedAt)));
  console.log(
    `${fetchedAt.toISOString()} ${nodes.length} over the casualty cut · ${nodes.length - kept.length} stale or bad host · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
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
  `GDELT collector: every ${GDELT_CONFIG.pollMinutes} min, >${GDELT_CONFIG.minKilled} killed or >${GDELT_CONFIG.minWounded} wounded`,
);
try {
  while (!stopping) {
    let wait = GDELT_CONFIG.pollMinutes;
    try {
      await collectOnce();
    } catch (e) {
      console.error('GDELT run failed:', (e as Error).message);
      wait = GDELT_CONFIG.retryMinutes;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
