// Picks the subreddits nobody watches whose posts are read for the "Possibly new" flag (docs/designs/unwatched-subreddits.md):
// candidates, not NSFW, English, the most subscribed first. They get status 'sampled': posts only, about once a day, never comments.
// Run: pnpm collect:reddit:sample -- [--top 3000] [--min-subscribers N] [--max-subscribers N]   (shows the list)
//      pnpm collect:reddit:sample -- --top 3000 --apply                                           (does it)
// Without --apply nothing is written. Running it again adds to the sample (candidates only), it never removes one: to drop a subreddit,
// set its status back to 'candidate'.
import { client as sql } from '../../store/db';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const num = (name: string): number | undefined => {
  const v = arg(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} needs a number`);
  return n;
};

const DAY = 24 * 3600;
const top = num('top') ?? 3000;
const min = num('min-subscribers') ?? 0;
const max = num('max-subscribers') ?? Number.MAX_SAFE_INTEGER;
const apply = process.argv.includes('--apply');

const picked = await sql<{ id: number; name: string; subscribers: string }[]>`
  SELECT id::int, name, subscribers::text FROM reddit_subreddits
  WHERE status = 'candidate' AND NOT over18 AND (lang IS NULL OR lang ILIKE 'en%')
    AND subscribers BETWEEN ${min} AND ${max}
  ORDER BY subscribers DESC
  LIMIT ${top}`;

console.log(
  `${picked.length} candidates match (top ${top}, ${min}–${max === Number.MAX_SAFE_INTEGER ? 'any' : max} subscribers). The first and last:`,
);
for (const s of [...picked.slice(0, 5), ...picked.slice(-3)])
  console.log(`  r/${s.name}  ${Number(s.subscribers).toLocaleString('en')}`);

if (!apply) {
  console.log('Nothing written. Add --apply to start reading their posts.');
} else {
  // Tier 3 (every 6 to 24 h), the first poll spread over a day so that they do not all come due at once.
  const res = await sql`
    UPDATE reddit_subreddits
    SET status = 'sampled', tier = 3, posts_interval_seconds = ${DAY},
        next_posts_at = now() + make_interval(secs => random() * ${DAY})
    WHERE id = ANY(${picked.map((p) => p.id)}::bigint[]) AND status = 'candidate'`;
  console.log(`${res.count} subreddits are now sampled.`);
}
await sql.end();
