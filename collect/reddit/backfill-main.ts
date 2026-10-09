// Run: pnpm collect:reddit:backfill [-- --days 7 | --until 2026-10-02] [-- --subs claudeai,politics] [-- --limit 20] [-- --rpm 60] [-- --workers 4]
//   --days N        back to N days ago, 00:00 UTC (default 7). Anything older is skipped as stale by analysis anyway.
//   --until D       or back to a date (YYYY-MM-DD, UTC)
//   --subs a,b      only these subreddits (for a trial)
//   --limit N       only the first N (tier 0 first, then by name)
//   --rpm N         requests per minute for this backfill (default 60; the live collector uses the same keys and about 116 of
//                   the 200 a minute the two keys allow)
//   --workers N     subreddits in flight at once (default 4)
// Writes to the database in .env, posts only. It reuses the live collector's writes, so running it twice is safe, and it
// never changes the live scheduling of a subreddit.
import { client } from '../../store/db';
import { loadKeys } from './client';
import { describeCut, MAX_PAGES, runRedditBackfill } from './backfill';
import { KeyPool } from './pool';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const num = (name: string, fallback: number, min: number, max: number) => {
  const v = Number(arg(name) ?? fallback);
  if (!Number.isFinite(v) || v < min || v > max) throw new Error(`--${name} wants a number from ${min} to ${max}`);
  return v;
};

let cutoff: Date;
if (arg('until') !== undefined) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(arg('until')!)) throw new Error('--until wants YYYY-MM-DD');
  cutoff = new Date(`${arg('until')}T00:00:00Z`);
} else {
  const days = num('days', 7, 1, 30);
  cutoff = new Date(Math.floor((Date.now() - days * 86_400_000) / 86_400_000) * 86_400_000);
}
const rpm = num('rpm', 60, 1, 150);
const workers = num('workers', 4, 1, 8);

const target = new URL(process.env.DATABASE_URL ?? 'postgres://unset/unset');
const database = target.pathname.replace(/^\//, '');
if (database === 'defaultdb') throw new Error('DATABASE_URL points at defaultdb, which belongs to other tools. Not writing.');

try {
  const only = arg('subs')?.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const all = await client<{ id: number; name: string }[]>`
    SELECT id::int, name FROM reddit_subreddits WHERE status = 'active' ORDER BY tier, name`;
  let subs = only ? all.filter((s) => only.includes(s.name.toLowerCase())) : all;
  if (only) {
    const missing = only.filter((n) => !subs.some((s) => s.name.toLowerCase() === n));
    if (missing.length) console.log(`not active in our registry, skipped: ${missing.join(', ')}`);
  }
  if (arg('limit') !== undefined) subs = subs.slice(0, num('limit', subs.length, 1, 100_000));
  if (subs.length === 0) throw new Error('no subreddits to do');

  const pool = new KeyPool(loadKeys());
  console.log(`Writing to "${database}" on ${target.hostname}`);
  console.log(`Reddit backfill: ${subs.length} subreddits, posts back to ${cutoff.toISOString().slice(0, 10)}, up to ${MAX_PAGES} pages each, ${rpm} requests/min, ${workers} at once, ${pool.size} keys`);
  const started = Date.now();
  const r = await runRedditBackfill({ pool, subs, cutoff, workers, maxRpm: rpm, log: (m) => console.log(`${new Date().toISOString()} ${m}`) });

  console.log(`\ndone in ${((Date.now() - started) / 60_000).toFixed(1)} min`);
  console.log(`  subreddits         ${r.subreddits}`);
  console.log(`  requests           ${r.requests}`);
  console.log(`  posts read         ${r.seen}  (newer than the cutoff)`);
  console.log(`  new posts saved    ${r.saved}  (the rest were already there)`);
  console.log(`  hit the 1,000 cap  ${r.truncated.length}${r.truncated.length ? '  (Reddit gives about 1,000 posts per subreddit; how far each got, the furthest from the cutoff first):' : ''}`);
  for (const t of r.truncated.slice(0, 15)) console.log(`      ${describeCut(t, cutoff)}`);
  if (r.truncated.length > 15) console.log(`      … and ${r.truncated.length - 15} more`);
  console.log(`  private or gone    ${r.skipped.length}`);
  console.log(`  failed             ${r.failed.length}${r.failed.length ? `  (${r.failed.slice(0, 5).map((f) => f.name).join(', ')}): run again with --subs` : ''}`);
  if (r.failed.length) process.exitCode = 1;
} finally {
  await client.end();
}
