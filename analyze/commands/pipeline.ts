// Analysis: starts the pipeline's loops and runs until stopped. What it does and how: analyze/README.md.
// Run: pnpm analyze
// Daily budget: ANALYSIS_DAILY_CAP_USD, in USD (default 20); "none" lifts it.
import { client as sql } from '../../store/db';
import { startOverrides } from '../lib/overrides';
import { startPipeline } from '../steps/loops';
import { dailyCapUsd } from '../lib/spend';
import { waitWithoutKey } from '../lib/openrouter';

const cap = dailyCapUsd(); // refuses a value that is not a number or "none": the command then does not start
await waitWithoutKey('Analysis');
await startOverrides(); // the models chosen on Settings → Analysis, read now and every minute
const pipeline = startPipeline({ dailyCapUsd: cap });
console.log(`Analysis started · daily budget ${cap === undefined ? 'none' : `$${cap}`}`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log('Stopping: each loop finishes the batch it holds');
  await pipeline.stop();
  await sql.end();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
