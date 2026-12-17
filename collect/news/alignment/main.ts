// Alignment collector: every 3 hours, read the pages where OpenAI and Anthropic list their misalignment reports, alignment posts
// and system cards, and where independent evaluators list their posts, and store the recent ones. The article text service then
// fetches the posts' text.
// Long-running: it loops until stopped; a page that failed is read again after a short wait, the others are not; a run in progress finishes first.
// Run: pnpm collect:alignment
import { client } from '../../../store/db';
import { errorText } from '../../_shared/util';
import { save } from '../_shared/save';
import { ALIGNMENT_CONFIG, PAGES } from './config';
import { fetchPage } from './fetch';
import { isRecent, parsePage, toArticle } from './transform';
import type { Page } from './types';

// Returns the pages that failed. One that fails does not stop the others.
async function collectOnce(pages: Page[]): Promise<Page[]> {
  const failed: Page[] = [];
  for (const page of pages) {
    try {
      const fetchedAt = new Date();
      const posts = parsePage(page, await fetchPage(page.url), fetchedAt);
      // These lists only grow: an empty one means that the page has changed, not that it was a quiet day.
      if (posts.length === 0) throw new Error('no posts in the page: it may have changed');
      const recent = posts.filter((p) => isRecent(p, fetchedAt));
      const added = await save(recent.map((p) => toArticle(page, p, fetchedAt)));
      console.log(
        `${fetchedAt.toISOString()} ${page.url}: ${posts.length} posts · ${recent.length} recent · ${added} new`,
      );
    } catch (e) {
      failed.push(page);
      console.error(`${page.url} failed: ${errorText(e)}`);
    }
  }
  return failed;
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

console.log(`Alignment collector: every ${ALIGNMENT_CONFIG.pollMinutes / 60} h, ${PAGES.length} pages`);
try {
  let pages = PAGES;
  let nextFullRun = 0;
  while (!stopping) {
    if (pages === PAGES) nextFullRun = Date.now() + ALIGNMENT_CONFIG.pollMinutes * 60_000;
    const failed = await collectOnce(pages);
    const untilFullRun = Math.max(0, (nextFullRun - Date.now()) / 60_000);
    const retry = failed.length > 0 && ALIGNMENT_CONFIG.retryMinutes < untilFullRun;
    pages = retry ? failed : PAGES;
    if (!stopping) await sleep(retry ? ALIGNMENT_CONFIG.retryMinutes : untilFullRun);
  }
} finally {
  await client.end();
}
