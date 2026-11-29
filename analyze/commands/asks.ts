// The asks worker: works on the asks made through the API (POST /twitter/asks) and the event lookups (POST /lookups) until stopped. What it does:
// analyze/steps/ask.ts and analyze/steps/lookup.ts.
// Run: pnpm analyze:asks
// Its cost counts toward the same daily budget as the pipeline: ANALYSIS_DAILY_CAP_USD, in USD (default 20); "none" lifts it.
import { errorText, exitIfHung } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { workerName } from '../lib/queue';
import { startOverrides } from '../lib/overrides';
import { asksOnce } from '../steps/ask';
import { lookupsOnce } from '../steps/lookup';
import { dailyCapUsd } from '../lib/spend';
import { waitWithoutKey } from '../lib/openrouter';

const cap = dailyCapUsd(); // refuses a value that is not a number or "none": the command then does not start
await waitWithoutKey('Asks worker');
const owner = workerName('asks');
const IDLE_MS = 5_000;
const ERROR_MS = 30_000;

await startOverrides(); // the models chosen on Settings → Analysis, read now and every minute

let stopping = false;
let wake: () => void = () => {};
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });

console.log(`Asks worker started · daily budget ${cap === undefined ? 'none' : `$${cap}`}`);
const loop = (async () => {
  while (!stopping) {
    // A slice is at most six model calls in parallel (each up to 3 minutes, 3 tries) and some queries; longer than this it is stuck.
    const disarm = exitIfHung('[asks]', 20);
    try {
      // Lookups first: they are one short step and someone is waiting for the page. An ask slice is longer.
      const did = (await lookupsOnce(owner, cap)) || (await asksOnce(owner, cap));
      disarm();
      if (!did && !stopping) await sleep(IDLE_MS);
    } catch (e) {
      disarm();
      console.error(`${new Date().toISOString()} [asks] failed: ${errorText(e)}`);
      if (!stopping) await sleep(ERROR_MS);
    }
  }
})();

const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log('Stopping: the slice in hand is finished first');
  wake();
  await loop;
  await sql.end();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
