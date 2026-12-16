// Alignment collector: every 3 hours, read the pages where OpenAI and Anthropic list their misalignment reports and alignment
// posts, and store the recent ones. The article text service then fetches the posts' text.
// Long-running: it loops until stopped; a run in which a page failed is followed by a short wait; a run in progress finishes first.
// Run: pnpm collect:alignment
import { client } from '../../../store/db';
import { errorText } from '../../_shared/util';
import { save } from '../_shared/save';
import { ALIGNMENT_CONFIG, PAGES } from './config';
import { fetchPage } from './fetch';
import { isRecent, parsePage, toArticle } from './transform';

// Returns how many pages failed. One that fails does not stop the others.
async function collectOnce(): Promise<number> {
  let failed = 0;
  for (const page of PAGES) {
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
      failed++;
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
  while (!stopping) {
    const failed = await collectOnce();
    if (!stopping) await sleep(failed ? ALIGNMENT_CONFIG.retryMinutes : ALIGNMENT_CONFIG.pollMinutes);
  }
} finally {
  await client.end();
}
