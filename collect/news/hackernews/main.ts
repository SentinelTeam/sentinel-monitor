// Hacker News collector: every hour, store the stories of the last 48 hours that have 10 points or more.
// Long-running: it loops until stopped; a failed run retries after a short wait; a run in progress finishes first.
// Run: pnpm collect:hn
import { client } from '../../../store/db';
import type { NewsArticleInsert } from '../../../store/schema';
import { save } from '../_shared/save';
import { HN_CONFIG } from './config';
import { fetchStories } from './fetch';
import { toArticle } from './transform';

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const hits = await fetchStories(fetchedAt);
  const rows = hits.map((h) => toArticle(h, fetchedAt)).filter((r): r is NewsArticleInsert => r !== null);
  const added = await save(rows);
  console.log(
    `${fetchedAt.toISOString()} ${hits.length} stories over ${HN_CONFIG.minPoints} points · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`,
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
  `Hacker News collector: every ${HN_CONFIG.pollMinutes} min, stories with ${HN_CONFIG.minPoints}+ points from the last ${HN_CONFIG.lookbackHours} h`,
);
try {
  while (!stopping) {
    let wait = HN_CONFIG.pollMinutes;
    try {
      await collectOnce();
    } catch (e) {
      console.error('Hacker News run failed:', (e as Error).message);
      wait = HN_CONFIG.retryMinutes;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
