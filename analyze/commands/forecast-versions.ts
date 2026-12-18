// Forecast the forecasting questions written today, in one version (GitHub issue 31).
//   pnpm analyze:forecast-versions                  version 1: the model alone
//   pnpm analyze:forecast-versions -- --version 2   monitor only: it first reads a report written from the monitor's own data
//   pnpm analyze:forecast-versions -- --version 3   web only: it first reads a report from a model that searches the web
//   pnpm analyze:forecast-versions -- --version 4   both reports. Run it after 2 and 3: it then reads the very reports they read
// Only the kept questions written today (UTC) that have no forecast in that version yet: run it twice and the second run does nothing.
// What it does: analyze/forecast/versions.ts. The forecasting is done by the Python program in forecaster/, which must be built first:
//   docker build -t sentinel-forecaster forecaster
// The daily budget (ANALYSIS_DAILY_CAP_USD, "none" lifts it) applies.
import { client as sql } from '../../store/db';
import { FORECASTS, forecastVersionOnce } from '../forecast/versions';
import { waitWithoutKey } from '../lib/openrouter';
import { startOverrides } from '../lib/overrides';
import { dailyCapUsd as readDailyCap } from '../lib/spend';

const at = process.argv.indexOf('--version');
const version = at > 0 ? Number(process.argv[at + 1]) : 1;
if (!FORECASTS.versions.includes(version)) {
  console.error(`--version wants one of ${FORECASTS.versions.join(', ')}, got "${process.argv[at + 1]}"`);
  process.exit(2);
}
const dailyCapUsd = readDailyCap(); // refuses a value that is not a number or "none": the command then does not start
await waitWithoutKey('Forecasts');
await startOverrides(); // the models chosen on Settings → Analysis

try {
  const out = await forecastVersionOnce(version, { dailyCapUsd, log: (m) => console.log(m) });
  console.log(JSON.stringify(out));
  process.exitCode = out.status === 'over-budget' ? 1 : 0;
} finally {
  await sql.end();
}
