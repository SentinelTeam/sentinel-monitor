// Wikipedia current events collector: every 3 hours, read today's page and the two days before it, and store the events.
// Long-running: it loops until stopped; a failed run retries after a short wait; a run in progress finishes first.
// Run: pnpm collect:wikinews
import { client } from '../../../store/db';
import { save } from '../_shared/save';
import { WIKINEWS_CONFIG } from './config';
import { fetchDays } from './fetch';
import { parseDay, toArticle } from './transform';

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const days = await fetchDays(fetchedAt, WIKINEWS_CONFIG.days);
  const events = days.flatMap((d) => parseDay(d.wikitext, d.day));
  const added = await save(events.map((e) => toArticle(e, fetchedAt)));
  console.log(
    `${fetchedAt.toISOString()} ${days.length} day pages · ${events.length} events · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`,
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
  `Wikipedia current events collector: every ${WIKINEWS_CONFIG.pollMinutes} min, the last ${WIKINEWS_CONFIG.days} days`,
);
try {
  while (!stopping) {
    let wait = WIKINEWS_CONFIG.pollMinutes;
    try {
      await collectOnce();
    } catch (e) {
      console.error('Wikipedia current events run failed:', (e as Error).message);
      wait = WIKINEWS_CONFIG.retryMinutes;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
