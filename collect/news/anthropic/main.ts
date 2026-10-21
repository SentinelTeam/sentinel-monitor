// Anthropic collector: every 3 hours, read the sitemap, look at the posts modified lately that we do not have yet, and store
// those published lately. The article text service then fetches the posts' text.
// Long-running: it loops until stopped; a failed run retries after a short wait; a run in progress finishes first.
// Run: pnpm collect:anthropic
import { and, eq, inArray } from 'drizzle-orm';
import { client, db } from '../../../store/db';
import { newsArticles } from '../../../store/schema';
import { save } from '../_shared/save';
import { ANTHROPIC_CONFIG } from './config';
import { fetchPages, fetchSitemap } from './fetch';
import { candidates, externalId, isRecent, parsePage, parseSitemap, toArticle } from './transform';

// Posts that were read and are too old to store (published long ago, modified lately by an edit), with the sitemap's modified
// time when they were read. Not stored, so the database does not know them: without this they would be read on every run until
// their edit is 14 days old. Kept in memory; after a restart they are read once more. Read again if edited again.
const tooOld = new Map<string, number>();

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const entries = parseSitemap(await fetchSitemap());
  // A sitemap with none of our sections is not a quiet day: the site has changed. Fail loudly so the log says so.
  if (entries.length === 0)
    throw new Error('no posts of the news, research or engineering sections in the sitemap: it may have changed');

  // Posts we already have are not fetched again: a post modified later (an edit) would otherwise be read every run for two weeks.
  const recent = candidates(entries, fetchedAt);
  const ids = recent.map(externalId);
  const have = new Set(
    ids.length
      ? (
          await db
            .select({ id: newsArticles.externalId })
            .from(newsArticles)
            .where(and(eq(newsArticles.origin, 'anthropic'), inArray(newsArticles.externalId, ids)))
        ).map((r) => r.id)
      : [],
  );
  const isKnownOld = (e: (typeof recent)[number]) => tooOld.get(externalId(e)) === e.modified.getTime();
  const knownOld = recent.filter(isKnownOld).length;
  const todo = recent.filter((e) => !have.has(externalId(e)) && !isKnownOld(e));

  const rows = [];
  let failed = 0;
  let old = 0;
  for (const [i, result] of (await fetchPages(todo.map((e) => e.url))).entries()) {
    const entry = todo[i]!;
    const page = result.html ? parsePage(result.html) : null;
    if (!page) {
      failed++;
      console.error(`  ${entry.url}: ${result.error ?? 'no title or publish date in the page'}`);
    } else if (!isRecent(page, fetchedAt)) {
      old++;
      tooOld.set(externalId(entry), entry.modified.getTime());
    } else {
      rows.push(toArticle(entry, page, fetchedAt));
    }
  }
  const added = await save(rows);
  console.log(
    `${fetchedAt.toISOString()} ${entries.length} posts in the sitemap · ${recent.length} modified lately · ${have.size} already stored · ${knownOld} known too old · ${todo.length} read · ${old} too old · ${failed} failed · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`,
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
  `Anthropic collector: every ${ANTHROPIC_CONFIG.pollMinutes / 60} h, the ${ANTHROPIC_CONFIG.sections.join(', ')} posts of the last ${ANTHROPIC_CONFIG.publishedWithinDays} days`,
);
try {
  while (!stopping) {
    let wait = ANTHROPIC_CONFIG.pollMinutes;
    try {
      await collectOnce();
    } catch (e) {
      console.error('Anthropic run failed:', (e as Error).message);
      wait = ANTHROPIC_CONFIG.retryMinutes;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
