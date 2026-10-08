// Article text service: fills news_articles.body with the article's text for rows whose body is only a snippet
// (GDELT, Google Alerts, Wikipedia, short RSS summaries). Analysis waits for a row to leave 'pending'.
// Long-running; a pass in progress finishes before the container stops.
// Run: pnpm collect:text
import { client } from '../../store/db';
import { TEXT_CONFIG } from './config';
import { runOnce } from './run';

let stopping = false;
let wake: (() => void) | undefined;
const sleep = (seconds: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, seconds * 1000);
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

console.log(`Article text service: ${TEXT_CONFIG.batchSize} rows per pass, ${TEXT_CONFIG.concurrency} pages at once`);
// A pass with nothing to do prints nothing, so an idle service looks like a hung one. This line says it is alive.
const HEARTBEAT_MS = 10 * 60_000;
let lastLine = Date.now();
let idlePasses = 0;

try {
  while (!stopping) {
    let handled = 0;
    try {
      handled = await runOnce();
    } catch (e) {
      console.error('Pass failed:', (e as Error).message);
      lastLine = Date.now(); // the error is the sign of life; "idle" would be wrong
    }
    if (handled > 0) {
      lastLine = Date.now();
      idlePasses = 0;
    } else if (!stopping) {
      idlePasses++;
      if (Date.now() - lastLine >= HEARTBEAT_MS) {
        console.log(`${new Date().toISOString()} idle: no pending rows (${idlePasses} checks)`);
        lastLine = Date.now();
        idlePasses = 0;
      }
      await sleep(TEXT_CONFIG.pollSeconds);
    }
  }
} finally {
  await client.end();
}
