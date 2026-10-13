// arXiv collector: every 30 minutes, store the newest papers of cs.AI, cs.LG, cs.CL, cs.CV and stat.ML.
// Long-running: it loops until stopped; a failed run retries after a short wait; a run in progress finishes first.
// Run: pnpm collect:arxiv
import { client } from '../../../store/db';
import type { NewsArticleInsert } from '../../../store/schema';
import { save } from '../_shared/save';
import { ARXIV_CONFIG } from './config';
import { fetchPapers } from './fetch';
import { toArticle } from './transform';

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const items = await fetchPapers();
  const rows = items.map((i) => toArticle(i, fetchedAt)).filter((r): r is NewsArticleInsert => r !== null);
  const added = await save(rows);
  console.log(`${fetchedAt.toISOString()} ${items.length} papers read · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`);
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

console.log(`arXiv collector: every ${ARXIV_CONFIG.pollMinutes} min, the newest ${ARXIV_CONFIG.pageSize * ARXIV_CONFIG.pages} papers of ${ARXIV_CONFIG.categories.join(', ')}`);
try {
  while (!stopping) {
    let wait = ARXIV_CONFIG.pollMinutes;
    try {
      await collectOnce();
    } catch (e) {
      console.error('arXiv run failed:', (e as Error).message);
      wait = ARXIV_CONFIG.retryMinutes;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
