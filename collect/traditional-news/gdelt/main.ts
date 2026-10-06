// GDELT collector: every 15 minutes, download the newest GKG file and store the high-casualty articles.
// Long-running, like usul's: it loops forever and a failed run retries after a short wait.
// Run: pnpm collect:gdelt
import { client } from '../../../store/db';
import { save } from '../shared/save';
import { GDELT_CONFIG } from './config';
import { fetchGkg } from './fetch';
import { isFresh, isGoodHost, parseGkg, toArticle } from './transform';

const sleep = (minutes: number) => new Promise((resolve) => setTimeout(resolve, minutes * 60_000));

async function collectOnce(): Promise<void> {
  const started = Date.now();
  const fetchedAt = new Date();
  const nodes = parseGkg(await fetchGkg());
  const kept = nodes.filter((n) => isFresh(n.date, fetchedAt) && isGoodHost(n.link));
  const added = await save(kept.map((n) => toArticle(n, fetchedAt)));
  console.log(
    `${fetchedAt.toISOString()} ${nodes.length} over the casualty cut · ${nodes.length - kept.length} stale or bad host · ${added} new · ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
}

// Close the database connection before exiting, so compose can stop the container cleanly.
async function shutdown(): Promise<void> {
  console.log('Shutting down');
  await client.end();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log(`GDELT collector: every ${GDELT_CONFIG.pollMinutes} min, >${GDELT_CONFIG.minKilled} killed or >${GDELT_CONFIG.minWounded} wounded`);
while (true) {
  try {
    await collectOnce();
    await sleep(GDELT_CONFIG.pollMinutes);
  } catch (e) {
    console.error('GDELT run failed:', (e as Error).message);
    await sleep(GDELT_CONFIG.retryMinutes);
  }
}
