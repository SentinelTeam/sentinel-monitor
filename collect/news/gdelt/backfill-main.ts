// Run: pnpm collect:gdelt:backfill [-- --days 7] [-- --concurrency 4] [-- --from 2026-10-03 --to 2026-10-10]
//   --days N          the last N days (default 7); the newest half hour is left to the live collector
//   --from D --to D   or an exact range, UTC dates, `to` not included
//   --concurrency N   files downloaded at once (default 4)
// Writes to the database in .env (DATABASE_URL). It only inserts, so it is safe to run again.
import { client } from '../../../store/db';
import { runBackfill } from './backfill';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const isDate = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const concurrency = Number(arg('concurrency') ?? 4);
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16)
  throw new Error('--concurrency wants a number from 1 to 16');

let from: Date;
let to: Date;
if (arg('from') !== undefined || arg('to') !== undefined) {
  if (!isDate(arg('from')) || !isDate(arg('to'))) throw new Error('--from and --to want YYYY-MM-DD');
  from = new Date(`${arg('from')}T00:00:00Z`);
  to = new Date(`${arg('to')}T00:00:00Z`);
  if (from >= to) throw new Error('--from must be before --to');
} else {
  const days = Number(arg('days') ?? 7);
  if (!Number.isFinite(days) || days <= 0 || days > 15)
    throw new Error('--days wants a number up to 15 (the live collector drops articles older than that)');
  to = new Date(Math.floor((Date.now() - 30 * 60_000) / 900_000) * 900_000);
  from = new Date(to.getTime() - days * 86_400_000);
}

// Say where it writes (never the password), and never to defaultdb: it holds the live data of the other tools.
const target = new URL(process.env.DATABASE_URL ?? 'postgres://unset/unset');
const database = target.pathname.replace(/^\//, '');
if (database === 'defaultdb')
  throw new Error('DATABASE_URL points at defaultdb, which belongs to other tools. Not writing.');
console.log(`Writing to database "${database}" on ${target.hostname}`);

console.log(`GDELT backfill: ${from.toISOString()} → ${to.toISOString()}, ${concurrency} files at once`);
const started = Date.now();
try {
  const r = await runBackfill({ from, to, concurrency, log: (m) => console.log(`${new Date().toISOString()} ${m}`) });
  console.log(`\ndone in ${((Date.now() - started) / 60_000).toFixed(1)} min`);
  console.log(`  files asked for   ${r.files}`);
  console.log(`  downloaded        ${r.downloaded}`);
  console.log(
    `  not on GDELT      ${r.missing.length}${r.missing.length ? `  (${r.missing.slice(0, 5).join(', ')}${r.missing.length > 5 ? ', …' : ''})` : ''}`,
  );
  console.log(`  failed            ${r.failed.length}${r.failed.length ? '  → run again; it only inserts' : ''}`);
  console.log(`  articles kept     ${r.articles}`);
  console.log(`  new rows saved    ${r.inserted}  (the rest were already there)`);
  if (r.failed.length) process.exitCode = 1;
} finally {
  await client.end();
}
