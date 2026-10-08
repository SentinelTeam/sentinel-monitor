// Analysis: the loop that runs the pipeline every 15 minutes. What it does, and its options: analyze/README.md.
import { client as sql } from '../store/db';
import { runAnalysis } from './pipeline';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : undefined;
};

const INTERVAL_MINUTES = 15;
const RETRY_MINUTES = 5; // wait after a run that threw

async function once() {
  const started = Date.now();
  const log = (msg: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
  return runAnalysis({
    sinceMinutes: arg('since') ?? 60,
    maxItems: arg('max-items') ?? 2000,
    maxCostUsd: arg('max-cost') ?? 5,
    dailyCapUsd: Number(process.env.ANALYSIS_DAILY_CAP_USD ?? 20),
    log,
  });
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
      const outcome = await once();
      if (outcome.status === 'done' && outcome.moreWaiting) continue; // more items waiting: run again now
    } catch (e) {
      console.error('Analysis run failed:', (e as Error).message);
      wait = RETRY_MINUTES;
    }
    if (!stopping) await sleep(wait);
  }
} finally {
  await sql.end();
}
