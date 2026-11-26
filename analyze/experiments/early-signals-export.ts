// Turns a run of early-signals.ts into the file the Countries page reads (api/country-leads/store.ts; set COUNTRY_LEADS_FILE to it). READ ONLY on the database:
// it looks up the report items each lead is related to. A lead the model marked 'covered' is left out.
//   pnpm tsx analyze/experiments/early-signals-export.ts analyze/experiments/data/early-signals/<run> [out.json]
// The default output is analyze/experiments/data/country-leads.json (git-ignored with the rest of data/: the leads quote what commenters said).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { client as sql } from '../../store/db';

interface RawLead {
  headline: string;
  summary: string;
  why_it_matters: string;
  importance: number;
  confidence: 'low' | 'medium' | 'high';
  coverage: 'covered' | 'related' | 'new';
  related_item_ids: number[];
  comment_ids: number[];
}

const dir = process.argv[2];
if (!dir) throw new Error('usage: early-signals-export.ts <run folder> [out.json]');
const out = process.argv[3] ?? new URL('./data/country-leads.json', import.meta.url).pathname;

const files = readdirSync(dir).filter((f) => f.endsWith('.leads.json'));
const rows: { date: string; country: string; lead: unknown }[] = [];
const ids = new Set<number>();
const parsed = files.map((f) => {
  const [country, ...d] = f.replace('.leads.json', '').split('-');
  return { country: country!, date: d.join('-'), leads: JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as RawLead[] };
});
const cids = new Set<number>();
for (const p of parsed)
  for (const l of p.leads) {
    l.related_item_ids.forEach((i) => ids.add(i));
    l.comment_ids.forEach((i) => cids.add(i));
  }

const found = await sql<{ id: number; title: string | null; summary: string | null; url: string | null }[]>`
  SELECT q.id::int AS id, q.summary,
         CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title WHEN 'chan_post' THEN ch.thread_subject END AS title,
         coalesce(n.url, p.url, c.url, t.url, ch.url) AS url
  FROM analyzable_items q
  LEFT JOIN news_articles n ON n.id = q.news_article_id
  LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id
  LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
  LEFT JOIN tweets t ON t.id = q.tweet_id
  LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
  WHERE q.id = ANY(${[...ids]}::bigint[])`;
const item = new Map(found.map((r) => [r.id, r]));
const commentRows = await sql<{ id: number; source: string; url: string | null; excerpt: string }[]>`
  SELECT c.id::int AS id, 'r/' || s.name AS source,
         coalesce(c.url, CASE WHEN p.permalink IS NOT NULL THEN 'https://www.reddit.com' || p.permalink END) AS url, left(btrim(c.body), 220) AS excerpt
  FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id JOIN reddit_subreddits s ON s.id = p.subreddit_id
  WHERE c.id = ANY(${[...cids]}::bigint[])`;
const comment = new Map(commentRows.map((r) => [r.id, r]));

for (const p of parsed) {
  p.leads
    .filter((l) => l.coverage !== 'covered')
    .forEach((l, i) => {
      rows.push({
        date: p.date,
        country: p.country,
        lead: {
          id: `${p.country}-${p.date}-${i}`,
          headline: l.headline,
          summary: l.summary,
          whyItMatters: l.why_it_matters,
          importance: Math.round(l.importance),
          confidence: l.confidence,
          coverage: l.coverage,
          related: l.related_item_ids
            .map((id) => item.get(id))
            .filter((r): r is NonNullable<typeof r> => !!r)
            .map((r) => ({ id: r.id, title: r.title, summary: r.summary ?? '', url: r.url })),
          evidence: l.comment_ids.map((id) => comment.get(id)).filter((r): r is NonNullable<typeof r> => !!r),
        },
      });
    });
}
writeFileSync(out, JSON.stringify(rows, null, 1));
console.log(`${rows.length} leads from ${files.length} windows -> ${out}`);
await sql.end();
