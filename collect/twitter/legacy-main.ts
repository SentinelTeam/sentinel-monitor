// Import the old worker's tweets of the past days into ours. READS the old database (read only), WRITES to the one in .env.
// Run: LEGACY_DATABASE_URL='postgresql://…' pnpm collect:twitter:backfill [-- --days 7 | --from 2026-10-03 --to 2026-10-10]
// The old connection string comes from the environment: type it for this run (`read -rs LEGACY_DATABASE_URL; export
// LEGACY_DATABASE_URL`) or, on your own machine only, keep it in .env (loaded automatically; never in the server's .env).
// Safe to run again: tweets are keyed by their Twitter id, so the second run inserts nothing new.
import { client } from '../../store/db';
import { runLegacyImport } from './legacy';
import { legacyPostgres } from './legacy-source';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const isDate = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

const legacyUrl = process.env.LEGACY_DATABASE_URL;
if (!legacyUrl)
  throw new Error(
    "LEGACY_DATABASE_URL is not set: the old worker's pooler URL. Type it for this run: read -rs LEGACY_DATABASE_URL; export LEGACY_DATABASE_URL",
  );

let from: Date;
let to: Date;
if (arg('from') !== undefined || arg('to') !== undefined) {
  if (!isDate(arg('from')) || !isDate(arg('to'))) throw new Error('--from and --to want YYYY-MM-DD');
  from = new Date(`${arg('from')}T00:00:00Z`);
  to = new Date(`${arg('to')}T00:00:00Z`);
  if (from >= to) throw new Error('--from must be before --to');
} else {
  const days = Number(arg('days') ?? 7);
  if (!Number.isFinite(days) || days <= 0 || days > 30) throw new Error('--days wants a number up to 30');
  to = new Date(Date.now() + 3_600_000); // a little past now: the newest rows
  from = new Date(Math.floor((Date.now() - days * 86_400_000) / 86_400_000) * 86_400_000); // midnight UTC, `days` ago
}

const target = new URL(process.env.DATABASE_URL ?? 'postgres://unset/unset');
const targetDb = target.pathname.replace(/^\//, '');
if (targetDb === 'defaultdb')
  throw new Error('DATABASE_URL points at defaultdb, which belongs to other tools. Not writing.');

const legacy = legacyPostgres(legacyUrl);
console.log(`Reading (read only) from "${legacy.database}" on ${legacy.host}`);
console.log(`Writing to "${targetDb}" on ${target.hostname}`);
console.log(`Tweets created ${from.toISOString()} → ${to.toISOString()}`);
const started = Date.now();
try {
  const r = await runLegacyImport({
    source: legacy,
    from,
    to,
    pauseMs: 300,
    log: (m) => console.log(`${new Date().toISOString()} ${m}`),
  });
  console.log(`\ndone in ${((Date.now() - started) / 60_000).toFixed(1)} min`);
  console.log(`  old rows read              ${r.scanned}`);
  console.log(`  created in the range       ${r.inRange}  (${r.retweets} of the imported ones are retweets)`);
  console.log(
    `  from accounts we lack      ${r.unknownAccount}${r.unknownNames.length ? `  (${r.unknownNames.join(', ')})` : ''}  → not imported`,
  );
  console.log(`  new rows saved             ${r.inserted}`);
  console.log(`  already in our table       ${r.alreadyThere}`);
} finally {
  await legacy.close();
  await client.end();
}
