// Google Alerts collector: every 30 minutes, fetch every alert's feed and store the new articles.
// Long-running: it loops until the container is stopped (a run in progress finishes first).
// Run: pnpm collect:galerts
import { client } from '../../../store/db';
import { collectFeeds } from '../_shared/collect';
import { FEEDS } from './config';
import { fetchFeed } from './fetch';
import { toArticle } from './transform';

const INTERVAL_MINUTES = 30;
const RETRY_MINUTES = 5; // wait after a run that threw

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
      await collectFeeds(FEEDS, fetchFeed, toArticle);
    } catch (e) {
      console.error('Google Alerts run failed:', (e as Error).message);
      wait = RETRY_MINUTES;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await client.end();
}
