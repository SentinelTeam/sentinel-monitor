// The research worker: works on the research runs made through the API (POST /research) until stopped. What it does: analyze/research/worker.ts
// and analyze/research/loop.ts (docs/designs/deep-research.md). It is separate from the asks worker because a run lasts minutes, and a lookup
// that someone is waiting for must not wait behind it.
// Run: pnpm analyze:research
// Its cost counts toward the same daily budget as the pipeline: ANALYSIS_DAILY_CAP_USD, in USD (default 20); "none" lifts it.
import { errorText, exitIfHung } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { workerName } from '../lib/queue';
import { startOverrides } from '../lib/overrides';
import { researchOnce } from '../research/worker';
import { dailyCapUsd } from '../lib/spend';
import { waitWithoutKey } from '../lib/openrouter';

const cap = dailyCapUsd(); // refuses a value that is not a number or "none": the command then does not start
await waitWithoutKey('Research worker');
const owner = workerName('research');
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

console.log(`Research worker started · daily budget ${cap === undefined ? 'none' : `$${cap}`}`);
const loop = (async () => {
  while (!stopping) {
    // A run is a few minutes (calls of up to 3 minutes, a few in a row); a run that has not moved for 30 minutes is stuck.
    const disarm = exitIfHung('[research]', 30);
    try {
      const did = await researchOnce(owner, cap);
      disarm();
      if (!did && !stopping) await sleep(IDLE_MS);
    } catch (e) {
      disarm();
      console.error(`${new Date().toISOString()} [research] failed: ${errorText(e)}`);
      if (!stopping) await sleep(ERROR_MS);
    }
  }
})();

const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log('Stopping: the run in hand is finished first');
  wake();
  await loop;
  await sql.end();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
