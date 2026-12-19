// Resolve the forecasting questions whose deadline has passed (GitHub issue 35). Experimental.
//   pnpm analyze:resolve-questions                at most 10 questions, the oldest deadlines first
//   pnpm analyze:resolve-questions -- --max 3     at most 3
// Only kept questions with no resolution yet: run it twice and the second run does nothing. Three readers settle each question; when they
// do not agree a stronger model decides (analyze/forecast/resolve.ts). What it stores: analyze/forecast/resolve-due.ts.
// Needs OPENROUTER_API_KEY and BRAVE_KEY. The daily budget (ANALYSIS_DAILY_CAP_USD, "none" lifts it) applies.
import { client as sql } from '../../store/db';
import { resolveDueOnce } from '../forecast/resolve-due';
import { waitWithoutKey } from '../lib/openrouter';
import { startOverrides } from '../lib/overrides';
import { dailyCapUsd as readDailyCap } from '../lib/spend';

const at = process.argv.indexOf('--max');
const max = at > 0 ? Number(process.argv[at + 1]) : undefined;
if (max !== undefined && !(Number.isInteger(max) && max > 0)) {
  console.error(`--max wants a whole number above 0, got "${process.argv[at + 1]}"`);
  process.exit(2);
}
const dailyCapUsd = readDailyCap(); // refuses a value that is not a number or "none": the command then does not start
await waitWithoutKey('Resolutions');
await startOverrides(); // the models chosen on Settings → Analysis

try {
  const out = await resolveDueOnce({ dailyCapUsd, max, log: (m) => console.log(m) });
  console.log(JSON.stringify(out));
  process.exitCode = out.status === 'over-budget' ? 1 : 0;
} finally {
  await sql.end();
}
