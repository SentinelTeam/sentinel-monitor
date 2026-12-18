// Write the forecasting questions of a weekly report by hand (what the pipeline does after each general weekly when FORECAST=on).
//   pnpm analyze:forecast                        the newest general weekly, if it has no questions yet
//   pnpm analyze:forecast -- --week 2026-12-11   the weekly that ends on that date. An older weekly is stored as backfilled: its
//                                                questions were written knowing what came after, so they are a sample, never to be scored
//   pnpm analyze:forecast -- --again             write questions for a weekly that already has a run (a question with the very same
//                                                text is not stored twice)
//   pnpm analyze:forecast -- --storylines 3      how many storylines get questions (default 5)
// What it does: analyze/forecast/job.ts. The daily budget (ANALYSIS_DAILY_CAP_USD, "none" lifts it) applies. Needs BRAVE_KEY for the web search.
import { client as sql } from '../../store/db';
import { forecastOnce } from '../forecast/job';
import { waitWithoutKey } from '../lib/openrouter';
import { startOverrides } from '../lib/overrides';
import { workerName } from '../lib/queue';
import { dailyCapUsd as readDailyCap } from '../lib/spend';

const value = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const week = value('week');
if (process.argv.includes('--week') && !(week && /^\d{4}-\d{2}-\d{2}$/.test(week))) {
  console.error(`--week wants YYYY-MM-DD, got "${week}"`);
  process.exit(2);
}
const storylines = value('storylines');
if (process.argv.includes('--storylines') && !(Number(storylines) >= 1)) {
  console.error(`--storylines wants a number, got "${storylines}"`);
  process.exit(2);
}
const dailyCapUsd = readDailyCap(); // refuses a value that is not a number or "none": the command then does not start
await waitWithoutKey('Forecast questions');
await startOverrides(); // the models chosen on Settings → Analysis

try {
  const out = await forecastOnce(workerName('forecast-cli'), {
    dailyCapUsd,
    weekEnd: week,
    again: process.argv.includes('--again'),
    storylines: storylines ? Number(storylines) : undefined,
    log: (m) => console.log(m),
  });
  console.log(JSON.stringify(out));
  process.exitCode = out.status === 'done' ? 0 : 1;
} finally {
  await sql.end();
}
