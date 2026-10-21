// arXiv collector: every 30 minutes, store the papers of cs.AI, cs.LG, cs.CL, cs.CV and stat.ML that are not stored yet.
// Long-running: it loops until stopped; a failed run retries after a short wait; a run in progress finishes first.
// Run: pnpm collect:arxiv
import { inArray, and, eq } from 'drizzle-orm';
import { client, db } from '../../../store/db';
import { newsArticles } from '../../../store/schema';
import { save } from '../_shared/save';
import { collectNewest } from './collect';
import { ARXIV_CONFIG } from './config';
import { fetchPage } from './fetch';

const storedIds = async (ids: string[]) =>
  new Set(
    ids.length
      ? (
          await db
            .select({ id: newsArticles.externalId })
            .from(newsArticles)
            .where(and(eq(newsArticles.origin, 'arxiv'), inArray(newsArticles.externalId, ids)))
        ).map((r) => r.id)
      : [],
  );
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, ARXIV_CONFIG.delayBetweenPagesMs));

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const now = new Date();
  const r = await collectNewest({ fetchPage, storedIds, save, pause, now });
  console.log(
    `${now.toISOString()} ${r.pages} pages · ${r.read} papers read · ${r.added} new · ${r.reachedStored ? 'reached papers already stored' : 'did NOT reach a stored page'} · ${((Date.now() - started) / 1000).toFixed(1)}s`,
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
  `arXiv collector: every ${ARXIV_CONFIG.pollMinutes} min, the newest papers of ${ARXIV_CONFIG.categories.join(', ')}, until one is already stored (at most ${ARXIV_CONFIG.pageSize * ARXIV_CONFIG.maxPages})`,
);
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
