// Make a report by hand.
//   pnpm analyze:report                          the report of the day that last ended (what the daily job makes, without waiting)
//   pnpm analyze:report -- --date 2026-10-08     the report of that day (06:00 UTC the day before -> 06:00 UTC that date),
//                                                made from the items published in it that passed stage 2
//   pnpm analyze:report -- --from 2026-10-03 --to 2026-10-08     one report for each day in the range
// A report for a date that already has one is stored as one more row; the reading pages show the newest.
// The daily budget (ANALYSIS_DAILY_CAP_USD, "none" lifts it) applies. Safe to run while `analyze` is running: only one
// report is made at a time (a lease), and one that is busy says so.
import { client as sql } from '../../store/db';
import { startOverrides } from '../lib/overrides';
import { workerName } from '../lib/queue';
import { reportOnce, reportWindow, windowOfDate } from '../steps/report';
import { dailyCapUsd as readDailyCap } from '../lib/spend';

await startOverrides(); // the models chosen on Settings → Analysis

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const isDate = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const dailyCapUsd = readDailyCap(); // refuses a value that is not a number or "none": the command then does not start

function datesToMake(): string[] {
  const date = arg('date');
  const from = arg('from');
  const to = arg('to');
  if (date !== undefined) {
    if (!isDate(date)) throw new Error(`--date wants YYYY-MM-DD, got "${date}"`);
    return [date];
  }
  if (from !== undefined || to !== undefined) {
    if (!isDate(from) || !isDate(to) || from > to)
      throw new Error('--from and --to want YYYY-MM-DD, and from must not be after to');
    const out: string[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1))
      out.push(d.toISOString().slice(0, 10));
    return out;
  }
  return [reportWindow(new Date()).date]; // the day that last ended
}

const owner = workerName('report-cli');
let failed = false;
try {
  for (const date of datesToMake()) {
    const out = await reportOnce(owner, {
      dailyCapUsd,
      window: windowOfDate(date),
      log: (m) => console.log(m),
    });
    console.log(`${date}: ${JSON.stringify(out)}`);
    if (out.status === 'failed' || out.status === 'busy' || out.status === 'over-budget') failed = true;
  }
} finally {
  await sql.end();
}
process.exitCode = failed ? 1 : 0;
