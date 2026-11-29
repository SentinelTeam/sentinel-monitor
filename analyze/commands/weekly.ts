// Make a weekly report by hand.
//   pnpm analyze:weekly                       the week that last ended (what the weekly job makes, without waiting for the hour)
//   pnpm analyze:weekly -- --date 2026-10-09  the week of the 7 daily reports ending on that date (the date of the last one)
//   pnpm analyze:weekly -- --topic ai         the weekly about one topic ("ai") instead of the general one; the general one is not touched
// A week that already has a report is stored as one more row; the newest counts. It reads the daily reports, so make those first.
// The daily budget (ANALYSIS_DAILY_CAP_USD, "none" lifts it) applies. Safe to run while `analyze` is running: only one weekly is made
// at a time (a lease).
import { client as sql } from '../../store/db';
import { startOverrides } from '../lib/overrides';
import { workerName } from '../lib/queue';
import { weeklyOnce } from '../steps/weekly';
import { dailyCapUsd as readDailyCap } from '../lib/spend';

await startOverrides(); // the models chosen on Settings → Analysis

const i = process.argv.indexOf('--date');
const date = i > 0 ? process.argv[i + 1] : undefined;
if (i > 0 && !(date && /^\d{4}-\d{2}-\d{2}$/.test(date))) {
  console.error(`--date wants YYYY-MM-DD, got "${date}"`);
  process.exit(2);
}
const t = process.argv.indexOf('--topic');
const topic = t > 0 ? process.argv[t + 1] : undefined;
const dailyCapUsd = readDailyCap(); // refuses a value that is not a number or "none": the command then does not start

try {
  const out = await weeklyOnce(workerName('weekly-cli'), {
    dailyCapUsd,
    weekEnd: date,
    topic,
    log: (m) => console.log(m),
  });
  console.log(JSON.stringify(out));
  process.exitCode = out.status === 'done' ? 0 : 1;
} finally {
  await sql.end();
}
