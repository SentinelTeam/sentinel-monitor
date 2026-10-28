// Add citations to a weekly report that is already stored (the top storylines and the week in brief, sentence by sentence with
// their sources). The result is stored as one more row for that week; the one it started from is left as it was.
//   pnpm analyze:cite                          the newest weekly there is
//   pnpm analyze:cite -- --date 2026-10-09     the newest weekly of the week whose last daily report is that date
//   pnpm analyze:cite -- --id 2                one stored weekly (weekly_digests.id)
//   pnpm analyze:cite -- --topic ai            the topic weeklies ("ai") instead of the general ones; without --topic a topic weekly is never touched
//   pnpm analyze:cite -- --dry-run             make it and print it, store nothing (it still costs the model calls, about $0.30)
// Safe to run while `analyze` is running: only one weekly job at a time (a lease).
import { client as sql } from '../store/db';
import { startOverrides } from './lib/overrides';
import { workerName } from './lib/queue';
import { citeWeekly } from './steps/weekly-cite';

await startOverrides(); // the models chosen on Settings → Analysis

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const id = arg('id');
const date = arg('date');
const topic = arg('topic');
if ((id !== undefined && !/^\d+$/.test(id)) || (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
  console.error('--id wants a number, --date wants YYYY-MM-DD');
  process.exit(2);
}
const raw = process.env.ANALYSIS_DAILY_CAP_USD;
const dailyCapUsd = raw === 'none' ? undefined : Number(raw ?? 20);

try {
  const out = await citeWeekly(workerName('weekly-cite-cli'), {
    weeklyId: id !== undefined ? Number(id) : undefined,
    weekEnd: date,
    topic,
    dryRun: process.argv.includes('--dry-run'),
    dailyCapUsd,
    log: (m) => console.log(m),
  });
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = out.status === 'done' || out.status === 'dry-run' ? 0 : 1;
} finally {
  await sql.end();
}
