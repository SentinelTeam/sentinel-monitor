// Traditional-news collector: every 30 minutes, fetch every enabled feed and store the new articles.
// Long-running: it loops until the container is stopped (a run in progress finishes first).
// Run: pnpm collect:news
import { client } from '../../../store/db';
import { mapLimited } from '../../lib/util';
import { save } from '../shared/save';
import type { NewsArticle } from '../shared/types';
import { FEEDS, type Feed } from './config';
import { fetchFeed } from './fetch';
import { toArticle } from './transform';

const CONCURRENCY = 6;
const INTERVAL_MINUTES = 30;
const RETRY_MINUTES = 5; // wait after a run that threw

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

async function collectAll(): Promise<void> {
  const enabled = FEEDS.filter((f) => !f.disabled);
  const started = Date.now();
  console.log(`${new Date().toISOString()} Collecting ${enabled.length} feeds (${FEEDS.length - enabled.length} disabled)`);
  const results = await mapLimited(enabled, CONCURRENCY, collect);
  console.table(results);
  const failed = results.filter((r) => r.error);
  const total = results.reduce((n, r) => n + r.new, 0);
  console.log(`${total} new articles · ${failed.length} feeds failed · ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (failed.length === results.length) console.error('Every feed failed: no network?');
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

try {
  while (!stopping) {
    let wait = INTERVAL_MINUTES;
    try {
      await collectAll();
    } catch (e) {
      console.error('News run failed:', (e as Error).message);
      wait = RETRY_MINUTES;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
