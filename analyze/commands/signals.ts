// The early-signals worker: once a day, writes the leads of each country for the day before, until stopped. What it does: analyze/steps/early-signals.ts.
// Run: pnpm analyze:signals
// Off unless EARLY_SIGNALS=on in .env (it starts and waits). Its cost counts toward the same daily budget as the pipeline:
// ANALYSIS_DAILY_CAP_USD, in USD (default 20); "none" lifts it. Needs migration 0019. One worker only.
import { errorText, exitIfHung } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { MODELS, SIGNALS } from '../config';
import { earlySignalsOnce } from '../steps/early-signals';
import { dailyCapUsd } from '../lib/spend';
import { waitWithoutKey } from '../lib/openrouter';

const cap = dailyCapUsd(); // refuses a value that is not a number or "none": the command then does not start
if (SIGNALS.enabled) await waitWithoutKey('Early signals');
const IDLE_MS = 10 * 60_000; // nothing to do: a day is looked at once, after the report's hour
const OFF_MS = 5 * 60_000;
const ERROR_MS = 60_000;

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
  SIGNALS.enabled
    ? `Early signals worker started · ${MODELS.signals} · after ${SIGNALS.hourUtc}:00 UTC · daily budget ${cap === undefined ? 'none' : `$${cap}`}`
    : 'Early signals worker started, but EARLY_SIGNALS is not "on" in .env: waiting',
);
const loop = (async () => {
  while (!stopping) {
    if (!SIGNALS.enabled) {
      await sleep(OFF_MS);
      continue;
    }
    // A slice is one model call (up to 3 tries of 3 minutes) and some queries; longer than this it is stuck.
    const disarm = exitIfHung('[signals]', 15);
    try {
      const did = await earlySignalsOnce(cap);
      disarm();
      if (did === 0 && !stopping) await sleep(IDLE_MS);
    } catch (e) {
      disarm();
      console.error(`${new Date().toISOString()} [signals] failed: ${errorText(e)}`);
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
