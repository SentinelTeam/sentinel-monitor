// Look at one RSS/Atom feed: fetch it the way the collector does and show what would be stored.
// Writes nothing and needs no database.
// Run: pnpm collect:rss:probe -- <feed URL, or a feed name from config.ts>
//   pnpm collect:rss:probe -- https://openai.com/news/rss.xml
//   pnpm collect:rss:probe -- "White House presidential actions"
import { type Feed, itemDate } from './feed';
import { FEEDS } from './config';
import { fetchFeed } from './fetch';
import { toArticle } from './transform';

const SHOW_ROWS = 5;
const DAY_MS = 86_400_000;

const arg = process.argv.slice(2).find((a) => a !== '--');

function usage(): never {
  console.log('Usage: pnpm collect:rss:probe -- <feed URL or feed name>\n\nFeeds in config.ts:');
  for (const f of FEEDS) console.log(`  ${f.name}${f.disabled ? '  (disabled)' : ''}`);
  process.exit(arg ? 1 : 0);
}

// A name or URL from config.ts uses that feed's own settings (headers, language); any other URL is probed as is.
function resolve(input: string): Feed {
  const known = FEEDS.find((f) => f.url === input || f.name.toLowerCase() === input.toLowerCase());
  if (known) return known;
  if (/^https?:\/\//.test(input)) return { name: input, url: input, origin: 'rss:probe', tags: [] };
  console.log(`"${input}" is not a URL or a feed name in config.ts.\n`);
  return usage();
}

const ago = (ms: number) =>
  (ms < 2 * 3_600_000
    ? `${Math.round(ms / 60_000)} min`
    : ms < 2 * DAY_MS
      ? `${Math.round(ms / 3_600_000)} h`
      : `${Math.round(ms / DAY_MS)} days`) + ' ago';
const clip = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : '-');

if (!arg) usage();
const feed = resolve(arg!);

console.log(`Feed: ${feed.name}\nURL:  ${feed.url}`);
if (feed.disabled) console.log(`Note: disabled in config.ts (${feed.disabled})`);

let items;
try {
  items = await fetchFeed(feed);
} catch (e) {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  console.log(`\nFAILED: ${err.cause?.code ?? err.cause?.message ?? err.message}`);
  process.exit(1);
}

const now = Date.now();
const rows = items.map((item) => toArticle(feed, item, new Date(now))).filter((r) => r !== null);
const dates = items.map((i) => itemDate(feed, i)?.getTime() ?? NaN).filter((t) => !Number.isNaN(t));
const guids = items.filter((i) => i.guid ?? (i as { id?: unknown }).id);
const guidIsLink = guids.filter((i) => (i.guid ?? (i as { id?: unknown }).id) === i.link);
const ids = new Set(rows.map((r) => r.externalId));
const newest = dates.length ? now - Math.max(...dates) : undefined;
const oldest = dates.length ? now - Math.min(...dates) : undefined;

console.log(`\nItems:         ${items.length}`);
console.log(
  `Become rows:   ${rows.length}${items.length > rows.length ? `  (${items.length - rows.length} skipped: no link or no title)` : ''}`,
);
console.log(
  `With a date:   ${dates.length}/${items.length}${newest !== undefined ? `  · newest ${ago(newest)} · oldest ${ago(oldest!)}` : ''}`,
);
console.log(
  `With a guid:   ${guids.length}/${items.length}${guids.length ? `  · guid is the link in ${guidIsLink.length}` : ''}  → ids come from ${feed.identity === 'google-alerts' ? 'a hash of the article URL (Google Alerts)' : guids.length ? 'the guid' : 'a hash of the URL'}`,
);

const warnings: string[] = [];
if (items.length === 0) warnings.push('the feed has no items');
if (newest !== undefined && newest > 30 * DAY_MS)
  warnings.push(`the newest item is ${ago(newest)}: the feed may be dead or have moved`);
const future = dates.filter((t) => t > now).length;
if (future > 0)
  warnings.push(
    `${future} of ${items.length} items are dated in the future (newest ${ago(newest!)}): the fetch time is stored for them. A feed in another time zone, written as a bare local time with no zone, looks like this: give it a utcOffset in config.ts. A feed that schedules posts is fine`,
  );
if (items.length > 0 && dates.length < items.length)
  warnings.push(`${items.length - dates.length} items have no usable date: the fetch time would be stored instead`);
if (rows.length > ids.size)
  warnings.push(`${rows.length - ids.size} rows share an id with another row and would collapse into one`);
if (rows.length > 0 && rows.every((r) => !r.body)) warnings.push('no item has a body: the feed gives only titles');
for (const w of warnings) console.log(`⚠ ${w}`);

console.log(`\nFirst ${Math.min(SHOW_ROWS, rows.length)} rows as they would be stored:`);
rows.slice(0, SHOW_ROWS).forEach((r, i) => {
  console.log(`\n${i + 1}. ${clip(r.title, 100)}`);
  console.log(`   url:          ${r.url}`);
  console.log(`   external_id:  ${clip(r.externalId, 80)}`);
  console.log(`   published_at: ${(r.publishedAt as Date).toISOString()}`);
  console.log(`   author:       ${clip(r.author, 60)}`);
  console.log(`   body:         ${clip(r.body, 100)}`);
});
