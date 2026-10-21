// NOAA space weather collector: every 15 minutes, read alerts.json and store the alerts issued in the last 7 days.
// Long-running: it loops until stopped; a failed run retries after a short wait; a run in progress finishes first.
// Run: pnpm collect:swpc
import { client } from '../../../store/db';
import type { NewsArticleInsert } from '../../../store/schema';
import { save } from '../_shared/save';
import { SWPC_CONFIG } from './config';
import { fetchAlerts } from './fetch';
import { isRecent, parseAlert, toArticle } from './transform';

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const alerts = await fetchAlerts();
  const parsed = alerts.map(parseAlert);
  const unknown = parsed.filter((p) => p === null).length;
  // Some messages we cannot read are possible; all of them is not a quiet day, it is a format that changed.
  if (alerts.length > 0 && unknown === alerts.length)
    throw new Error('none of the alerts could be read: the message format may have changed');
  const rows: NewsArticleInsert[] = parsed
    .filter((p) => p !== null)
    .filter((p) => isRecent(p, fetchedAt))
    .map((p) => toArticle(p, fetchedAt));
  const added = await save(rows);
  console.log(
    `${fetchedAt.toISOString()} ${alerts.length} alerts in the file · ${rows.length} recent · ${unknown} unreadable · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`,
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
  `NOAA space weather collector: every ${SWPC_CONFIG.pollMinutes} min, the alerts of the last ${SWPC_CONFIG.maxAgeDays} days`,
);
try {
  while (!stopping) {
    let wait = SWPC_CONFIG.pollMinutes;
    try {
      await collectOnce();
    } catch (e) {
      console.error('NOAA space weather run failed:', (e as Error).message);
      wait = SWPC_CONFIG.retryMinutes;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
