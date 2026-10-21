// Load the legacy subreddit list into reddit_subreddits. Safe to re-run: existing rows are left alone.
// Run: pnpm collect:reddit:seed   (add -- --dry-run to only print the counts)
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { parse } from 'csv-parse';
import { client, db } from '../../store/db';
import { redditSubreddits } from '../../store/schema';
import { chunk } from '../_shared/util';

type NewSubreddit = typeof redditSubreddits.$inferInsert;

const SEED_FILE = new URL('./seed/legacy-subreddits.csv.gz', import.meta.url);

// Starting poll intervals per tier, inside the ranges in docs/designs/reddit-collector.md. Adaptive later.
const INTERVAL_SECONDS: Record<number, number> = { 0: 5 * 60, 1: 30 * 60, 2: 3 * 3600, 3: 12 * 3600 };

interface LegacyRow {
  name: string;
  tier: string;
  monitoring_type: string;
  country_code: string;
  subscribers: string;
  is_nsfw: string;
  primary_language: string;
  is_active: string;
}

// The old tool's monitoring_type becomes a scope. Countries carry their code: country:IN.
function scopesFor(row: LegacyRow): string[] {
  const type = row.monitoring_type;
  if (!type) return [];
  const country = row.country_code ? `country:${row.country_code.toUpperCase()}` : null;
  if (type === 'ai_focus') return ['ai'];
  if (type === 'country') return country ? [country] : ['country'];
  if (type === 'city') return country ? ['city', country] : ['city'];
  return [type]; // region, cyber, health, news, finance, military, climate, extremism, disinfo, ...
}

function toSubreddit(row: LegacyRow, now: Date): NewSubreddit {
  const legacyTier = Number(row.tier);
  const subscribers = row.subscribers ? Number(row.subscribers) : null;
  // Only what the old tool watched (its tier 0 and 1) AND gave a type is polled; without a type no
  // desk would ever see it. Everything else is a candidate for later classification.
  // Note: the old is_active meant "monitored by the old tool", not "the subreddit exists".
  const active = legacyTier <= 1 && row.monitoring_type !== '';
  const tier = active ? legacyTier : 3;
  const interval = INTERVAL_SECONDS[tier]!;
  // Spread first polls over one interval so every subreddit isn't due at the same moment.
  const firstPoll = () => new Date(now.getTime() + Math.random() * interval * 1000);

  return {
    name: row.name,
    tier,
    scopes: scopesFor(row),
    status: active ? 'active' : 'candidate',
    subscribers,
    over18: row.is_nsfw === 't',
    lang: row.primary_language || null,
    discoveredVia: 'legacy-import',
    postsIntervalSeconds: active ? interval : null,
    nextPostsAt: active ? firstPoll() : null,
    commentsIntervalSeconds: active ? interval : null,
    nextCommentsAt: active ? firstPoll() : null,
  };
}

const now = new Date();
const rows = new Map<string, NewSubreddit>(); // the file has a few names twice; keep the first (lowest tier)
const parser = createReadStream(SEED_FILE)
  .pipe(createGunzip())
  .pipe(parse({ columns: true }));
for await (const row of parser as AsyncIterable<LegacyRow>) {
  if (row.name && !rows.has(row.name)) rows.set(row.name, toSubreddit(row, now));
}

const all = [...rows.values()];
const count = (pred: (r: NewSubreddit) => boolean) => all.filter(pred).length;
console.log(`${all.length} subreddits in the seed file`);
console.log(
  `active: tier 0 = ${count((r) => r.status === 'active' && r.tier === 0)}, tier 1 = ${count((r) => r.status === 'active' && r.tier === 1)} · candidates = ${count((r) => r.status === 'candidate')}`,
);

if (process.argv.includes('--dry-run')) {
  await client.end();
  process.exit(0);
}

let inserted = 0;
try {
  for (const batch of chunk(all, 2_000)) {
    const result = await db
      .insert(redditSubreddits)
      .values(batch)
      .onConflictDoNothing({ target: redditSubreddits.name })
      .returning({ id: redditSubreddits.id });
    inserted += result.length;
  }
  console.log(`${inserted} inserted, ${all.length - inserted} already present`);
} finally {
  await client.end();
}
