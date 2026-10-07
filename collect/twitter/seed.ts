// Load the legacy account list into twitter_accounts. Safe to re-run: existing rows are left alone.
// Run: pnpm collect:twitter:seed   (add -- --dry-run to only print the counts)
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { parse } from 'csv-parse';
import { client, db } from '../../store/db';
import { twitterAccounts } from '../../store/schema';
import { chunk } from '../_shared/util';

type NewAccount = typeof twitterAccounts.$inferInsert;

const SEED_FILE = new URL('./seed/legacy-accounts.csv.gz', import.meta.url);

// Tiers come from the lists (docs/designs/twitter-collector.html, figure 2). An account takes its highest tier.
const TIER_0 = new Set(['signal', 'whitehouse', 'osint']);
const TIER_1 = new Set([
  'russia-ukraine-nato', 'biorisk', 'econ', 'venezuela', 'climate', 'mainstream-us-media',
  'us-politics-commentators', 'agriculture', 'solar-storms', 'cyber', 'baltic-sea',
  'natural-disasters', 'general-tech', 'forecasting', 'ai-industry-and-safety', 'freight',
  'ai', 'ai-og', 'ai-autonomous-agents-mvp',
]);
const DROPPED_LISTS = new Set(['test_list', 'ca-users-test']);
const RENAMED_LISTS: Record<string, string> = { all: 'nuno-following' }; // the old tool renamed it later

// Starting poll intervals per tier, inside the tier's range. They adapt from the first polls on.
const INTERVAL_SECONDS: Record<number, number> = { 0: 15 * 60, 1: 3600, 2: 6 * 3600 };

interface LegacyRow {
  username: string;
  legacy_list: string;
  lists: string;
}

function listsOf(row: LegacyRow): string[] {
  const names = [row.legacy_list, ...row.lists.split(';')]
    .map((l) => l.trim().toLowerCase())
    .map((l) => RENAMED_LISTS[l] ?? l)
    .filter((l) => l && !DROPPED_LISTS.has(l));
  return [...new Set(names)].sort();
}

function toAccount(row: LegacyRow, now: Date): NewAccount {
  const lists = listsOf(row);
  const tier = lists.some((l) => TIER_0.has(l)) ? 0 : lists.some((l) => TIER_1.has(l)) ? 1 : 2;
  const interval = INTERVAL_SECONDS[tier]!;
  return {
    username: row.username.trim().replace(/^@/, ''),
    lists,
    tier,
    status: 'active',
    addedVia: 'legacy-import',
    intervalSeconds: interval,
    // Spread first polls over one interval so every account isn't due at the same moment.
    nextPollAt: new Date(now.getTime() + Math.random() * interval * 1000),
  };
}

const now = new Date();
const rows = new Map<string, NewAccount>(); // keyed by lowercase username, like the unique index
const parser = createReadStream(SEED_FILE).pipe(createGunzip()).pipe(parse({ columns: true }));
for await (const row of parser as AsyncIterable<LegacyRow>) {
  const account = toAccount(row, now);
  if (account.username && !rows.has(account.username.toLowerCase())) rows.set(account.username.toLowerCase(), account);
}

const all = [...rows.values()];
const count = (tier: number) => all.filter((r) => r.tier === tier).length;
console.log(`${all.length} accounts in the seed file: tier 0 = ${count(0)}, tier 1 = ${count(1)}, tier 2 = ${count(2)}`);
console.log(`in no list: ${all.filter((r) => r.lists!.length === 0).length}`);

if (process.argv.includes('--dry-run')) {
  await client.end();
  process.exit(0);
}

let inserted = 0;
try {
  for (const batch of chunk(all, 1_000)) {
    const result = await db.insert(twitterAccounts).values(batch).onConflictDoNothing().returning({ id: twitterAccounts.id });
    inserted += result.length;
  }
  console.log(`${inserted} inserted, ${all.length - inserted} already present`);
} finally {
  await client.end();
}
