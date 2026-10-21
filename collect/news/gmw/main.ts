// GMW military news collector: every 6 hours, read the front page of mil.gmw.cn and store the recent articles it links.
// The article text service then fetches each article's text. Long-running: it loops until stopped; a failed run retries
// after a short wait; a run in progress finishes first.
// Run: pnpm collect:gmw
import { client } from '../../../store/db';
import { save } from '../_shared/save';
import { GMW_CONFIG } from './config';
import { fetchFrontPage } from './fetch';
import { parseFrontPage, recent, toArticle } from './transform';

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const links = parseFrontPage(await fetchFrontPage());
  // A page with no article links is not a quiet day: the layout has changed. Fail loudly so the log says so.
  if (links.length === 0) throw new Error('no article links on the front page: the layout may have changed');
  const kept = recent(links, fetchedAt);
  const added = await save(kept.map((l) => toArticle(l, fetchedAt)));
  console.log(
    `${fetchedAt.toISOString()} ${links.length} links · ${kept.length} recent · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`,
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
  `GMW collector: every ${GMW_CONFIG.pollMinutes / 60} h, the articles of the last ${GMW_CONFIG.maxAgeDays} days`,
);
try {
  while (!stopping) {
    let wait = GMW_CONFIG.pollMinutes;
    try {
      await collectOnce();
    } catch (e) {
      console.error('GMW run failed:', (e as Error).message);
      wait = GMW_CONFIG.retryMinutes;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
