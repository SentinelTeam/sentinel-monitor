// The novelty worker: works through the kept items that have no vector yet, until stopped. What it does: analyze/steps/novelty.ts.
// Run: pnpm analyze:novelty
// Off unless NOVELTY=on in .env (it starts and waits). Its cost counts toward the same daily budget as the pipeline:
// ANALYSIS_DAILY_CAP_USD, in USD (default 20); "none" lifts it. One worker only: see the header of the step.
import { errorText, exitIfHung } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { NOVELTY } from '../config';
import { noveltyOnce } from '../steps/novelty';
import { dailyCapUsd } from '../lib/spend';
import { waitWithoutKey } from '../lib/openrouter';

const cap = dailyCapUsd(); // refuses a value that is not a number or "none": the command then does not start
if (NOVELTY.enabled) await waitWithoutKey('Novelty worker');
const IDLE_MS = 60_000; // nothing to do: kept items arrive a few at a time
const OFF_MS = 5 * 60_000;
const ERROR_MS = 30_000;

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
  NOVELTY.enabled
    ? `Novelty worker started · ${NOVELTY.model} · daily budget ${cap === undefined ? 'none' : `$${cap}`}`
    : 'Novelty worker started, but NOVELTY is not "on" in .env: waiting',
);
const loop = (async () => {
  while (!stopping) {
    if (!NOVELTY.enabled) {
      await sleep(OFF_MS);
      continue;
    }
    // A slice is one embedding call (up to 2 minutes, 3 tries) and some queries; longer than this it is stuck.
    const disarm = exitIfHung('[novelty]', 10);
    try {
      const did = await noveltyOnce(cap);
      disarm();
      if (did === 0 && !stopping) await sleep(IDLE_MS);
    } catch (e) {
      disarm();
      console.error(`${new Date().toISOString()} [novelty] failed: ${errorText(e)}`);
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
