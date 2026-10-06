// Traditional-news collector: fetch every enabled feed once, store new articles, exit.
// Run: pnpm collect:news
import { client } from '../../../store/db';
import { mapLimited } from '../../lib/util';
import { save } from '../shared/save';
import type { NewsArticle } from '../shared/types';
import { FEEDS, type Feed } from './config';
import { fetchFeed } from './fetch';
import { toArticle } from './transform';

const CONCURRENCY = 6;

type Result = { feed: string; fetched: number; new: number; error?: string };

async function collect(feed: Feed): Promise<Result> {
  const fetchedAt = new Date();
  try {
    const items = await fetchFeed(feed);
    const rows = items.map((item) => toArticle(feed, item, fetchedAt)).filter((r): r is NewsArticle => r !== null);
    return { feed: feed.name, fetched: rows.length, new: await save(rows) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { feed: feed.name, fetched: 0, new: 0, error: (err.cause?.code ?? err.message).slice(0, 80) };
  }
}

const enabled = FEEDS.filter((f) => !f.disabled);
const started = Date.now();
console.log(`Collecting ${enabled.length} feeds (${FEEDS.length - enabled.length} disabled)`);

try {
  const results = await mapLimited(enabled, CONCURRENCY, collect);
  console.table(results);
  const failed = results.filter((r) => r.error);
  const total = results.reduce((n, r) => n + r.new, 0);
  console.log(`${total} new articles · ${failed.length} feeds failed · ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (failed.length === results.length) process.exitCode = 1;
} finally {
  await client.end();
}
