// The places worker: works through the kept items that have no places extracted yet, until stopped. What it does: analyze/steps/places.ts.
// Run: pnpm analyze:places
// Off unless PLACES=on in .env (it starts and waits). Its cost counts toward the same daily budget as the pipeline:
// ANALYSIS_DAILY_CAP_USD, in USD (default 20); "none" lifts it. One worker only: see the header of the step.
import { errorText, exitIfHung } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { PLACES } from '../config';
import { startOverrides } from '../lib/overrides';
import { placesOnce } from '../steps/places';
import { dailyCapUsd } from '../lib/spend';
import { waitWithoutKey } from '../lib/openrouter';

const cap = dailyCapUsd(); // refuses a value that is not a number or "none": the command then does not start
if (PLACES.enabled) await waitWithoutKey('Places worker');
const IDLE_MS = 60_000; // nothing to do: kept items arrive a few at a time
const OFF_MS = 5 * 60_000;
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

console.log(
  PLACES.enabled
    ? `Places worker started · last ${PLACES.lookbackDays} days · daily budget ${cap === undefined ? 'none' : `$${cap}`}`
    : 'Places worker started, but PLACES is not "on" in .env: waiting',
);
const loop = (async () => {
  while (!stopping) {
    if (!PLACES.enabled) {
      await sleep(OFF_MS);
      continue;
    }
    // A slice is at most six model calls in parallel (each up to 3 minutes, 3 tries) and some queries; longer than this it is stuck.
    const disarm = exitIfHung('[places]', 20);
    try {
      const did = await placesOnce(cap);
      disarm();
      if (did === 0 && !stopping) await sleep(IDLE_MS);
    } catch (e) {
      disarm();
      console.error(`${new Date().toISOString()} [places] failed: ${errorText(e)}`);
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
