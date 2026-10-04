// Freeze what every desk sees right now into one digests row.
// Run: pnpm digest   (the desk view covers the last 24 hours)
import { client as sql } from '../../store/db';
import { DigestContent, deskLabel, type DigestDesk, type DigestStory } from './schema';

const WINDOW_HOURS = 24; // fixed by the desk_stories view
const ITEMS_PER_STORY = 5;

interface DeskRow {
  scope: string;
  story_id: string;
  title: string;
  summary: string | null;
  relevance: number;
  independent_sources: number;
  evidence_24h: number;
  first_seen: string;
  last_seen: string;
  bucket: 'new' | 'moved' | 'weak';
}
interface ItemRow {
  story_id: string;
  kind: 'news_article' | 'reddit_post' | 'reddit_comment' | 'tweet';
  source: string;
  text: string;
  url: string | null;
  published_at: string;
  note: string | null;
}

const rows = await sql<DeskRow[]>`
  SELECT scope, story_id::text, title, summary, relevance, independent_sources, evidence_24h,
         first_seen::text, last_seen::text, bucket
  FROM desk_stories
  WHERE bucket IN ('new', 'moved', 'weak')
  ORDER BY relevance DESC, independent_sources DESC, last_seen DESC`;

// The most recent evidence items of every story in the digest, at most ITEMS_PER_STORY each.
const storyIds = [...new Set(rows.map((r) => r.story_id))];
const items = await sql<ItemRow[]>`
  SELECT story_id::text, kind, source, text, url, published_at::text, note FROM (
    SELECT si.story_id,
           CASE WHEN n.id IS NOT NULL THEN 'news_article' WHEN p.id IS NOT NULL THEN 'reddit_post'
                WHEN c.id IS NOT NULL THEN 'reddit_comment' ELSE 'tweet' END AS kind,
           COALESCE(n.origin, 'r/' || sp.name, 'r/' || sc.name, '@' || t.author) AS source,
           COALESCE(n.title, p.title, left(c.body, 200), left(t.body, 200)) AS text,
           COALESCE(n.url, p.permalink, c.url, t.url) AS url,
           COALESCE(n.published_at, p.published_at, c.published_at, t.published_at) AS published_at,
           si.note,
           row_number() OVER (PARTITION BY si.story_id ORDER BY si.added_at DESC) AS rn
    FROM story_items si
    LEFT JOIN news_articles n ON n.id = si.news_article_id
    LEFT JOIN reddit_posts p ON p.id = si.reddit_post_id
    LEFT JOIN reddit_subreddits sp ON sp.id = p.subreddit_id
    LEFT JOIN reddit_comments c ON c.id = si.reddit_comment_id
    LEFT JOIN reddit_posts pc ON pc.id = c.post_id
    LEFT JOIN reddit_subreddits sc ON sc.id = pc.subreddit_id
    LEFT JOIN tweets t ON t.id = si.tweet_id
    WHERE si.story_id = ANY(${storyIds}::bigint[]) AND si.kind = 'evidence'
  ) ranked
  WHERE rn <= ${ITEMS_PER_STORY}`;
const itemsOf = new Map<string, ItemRow[]>();
for (const i of items) itemsOf.set(i.story_id, [...(itemsOf.get(i.story_id) ?? []), i]);

const desks = new Map<string, DigestDesk>();
for (const r of rows) {
  const desk = desks.get(r.scope) ?? { scope: r.scope, label: deskLabel(r.scope), new: [], moved: [], weak: [] };
  const story: DigestStory = {
    storyId: Number(r.story_id),
    title: r.title,
    summary: r.summary,
    relevance: r.relevance,
    sources: r.independent_sources,
    evidence24h: r.evidence_24h,
    firstSeen: new Date(r.first_seen).toISOString(),
    lastSeen: new Date(r.last_seen).toISOString(),
    items: (itemsOf.get(r.story_id) ?? []).map((i) => ({
      kind: i.kind,
      source: i.source,
      text: i.text,
      url: i.url,
      publishedAt: new Date(i.published_at).toISOString(),
      note: i.note,
    })),
  };
  desk[r.bucket].push(story);
  desks.set(r.scope, desk);
}

// Desks with the most new and moved stories first; desks with only weak stories last.
const ordered = [...desks.values()].sort(
  (a, b) => b.new.length + b.moved.length - (a.new.length + a.moved.length) || b.weak.length - a.weak.length,
);
const now = new Date();
const content = DigestContent.parse({
  date: now.toISOString().slice(0, 10),
  generatedAt: now.toISOString(),
  windowHours: WINDOW_HOURS,
  desks: ordered,
});

try {
  const digestId = await sql.begin(async (tx) => {
    const [run] = await tx<{ id: number }[]>`
      INSERT INTO runs (pipeline, window_start, window_end, status, finished_at, counts)
      VALUES ('digest', ${new Date(now.getTime() - WINDOW_HOURS * 3_600_000).toISOString()}::timestamptz,
              ${now.toISOString()}::timestamptz, 'done', now(),
              ${JSON.stringify({ desks: ordered.length, stories: storyIds.length })}::jsonb)
      RETURNING id::int`;
    const [d] = await tx<{ id: number }[]>`
      INSERT INTO digests (date, run_id, content)
      VALUES (${content.date}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb)
      RETURNING id::int`;
    return d!.id;
  });
  const sum = (k: 'new' | 'moved' | 'weak') => ordered.reduce((n, d) => n + d[k].length, 0);
  console.log(
    `digest ${digestId} for ${content.date}: ${ordered.length} desks · ${sum('new')} new · ${sum('moved')} moved · ${sum('weak')} weak (${storyIds.length} distinct stories)`,
  );
} finally {
  await sql.end();
}
