// Make a report by hand.
//   pnpm analyze:report                          the report of what is ready now (what the daily job does, without waiting)
//   pnpm analyze:report -- --date 2026-10-08     the report of that day (06:00 UTC the day before -> 06:00 UTC that date),
//                                                made from the items published in it that passed stage 2
//   pnpm analyze:report -- --from 2026-10-03 --to 2026-10-08     one report for each day in the range
// A report for a date that already has one is stored as one more row; the reading pages show the newest.
// The daily budget (ANALYSIS_DAILY_CAP_USD, "none" lifts it) applies. Safe to run while `analyze` is running: only one
// report is made at a time (a lease), and one that is busy says so.
import { client as sql } from '../store/db';
import { workerName } from './lib/queue';
import { reportOnce, windowOfDate } from './steps/report';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const isDate = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const raw = process.env.ANALYSIS_DAILY_CAP_USD;
const dailyCapUsd = raw === 'none' ? undefined : Number(raw ?? 20);

function datesToMake(): (string | null)[] {
  const date = arg('date');
  const from = arg('from');
  const to = arg('to');
  if (date !== undefined) {
    if (!isDate(date)) throw new Error(`--date wants YYYY-MM-DD, got "${date}"`);
    return [date];
  }
  if (from !== undefined || to !== undefined) {
    if (!isDate(from) || !isDate(to) || from > to) throw new Error('--from and --to want YYYY-MM-DD, and from must not be after to');
    const out: string[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
    return out;
  }
  return [null];
}

const owner = workerName('report-cli');
let failed = false;
try {
  for (const date of datesToMake()) {
    const out = await reportOnce(owner, {
      dailyCapUsd,
      window: date ? windowOfDate(date) : undefined,
      log: (m) => console.log(m),
    });
    console.log(`${date ?? 'now'}: ${JSON.stringify(out)}`);
    if (out.status === 'failed' || out.status === 'busy' || out.status === 'over-budget') failed = true;
  }
} finally {
  await sql.end();
}
process.exitCode = failed ? 1 : 0;
