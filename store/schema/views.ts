import { sql } from 'drizzle-orm';
import { bigint, integer, pgView, smallint, text, timestamp } from 'drizzle-orm/pg-core';

// ── cross-source read ───────────────────────────────────────────────────

// Every collected item, from all five source tables, in one shape. Stores nothing.
export const analyzableItems = pgView('analyzable_items', {
  kind: text('kind').notNull(),
  id: bigint('id', { mode: 'number' }).notNull(),
  url: text('url'),
  author: text('author'),
  text: text('text'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  collectedAt: timestamp('collected_at', { withTimezone: true }).notNull(),
}).as(sql`
  SELECT 'reddit_post' AS kind, id, url, author,
         title || coalesce(E'\n\n' || body, '') AS text, published_at, collected_at
    FROM reddit_posts
  UNION ALL
  SELECT 'reddit_comment', id, url, author, body, published_at, collected_at
    FROM reddit_comments
  UNION ALL
  SELECT 'tweet', id, url, author, body, published_at, collected_at
    FROM tweets
  UNION ALL
  SELECT 'news_article', id, url, author,
         title || coalesce(E'\n\n' || body, ''), published_at, collected_at
    FROM news_articles
  UNION ALL
  SELECT 'chan_post', id, url, author, body, published_at, collected_at
    FROM chan_posts
`);

// ── desk view: what each desk sees right now ────────────────────────────

// One row per (desk, story), with the story's bucket for the last 24 hours:
//   new    the story reached this desk in the last 24 h (and isn't a first-run baseline)
//   moved  it got new evidence in the last 24 h
//   weak   new or moved, but backed by fewer than 2 independent sources
//   quiet  nothing in the last 24 h
// "Independent source" is a proxy until there is an outlets table: a news origin, a subreddit,
// a Twitter author or a 4chan board. Restatements don't count; neither do two items from one source.
export const deskStories = pgView('desk_stories', {
  scope: text('scope').notNull(),
  storyId: bigint('story_id', { mode: 'number' }).notNull(),
  title: text('title').notNull(),
  summary: text('summary'),
  relevance: smallint('relevance').notNull(),
  ref: text('ref'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull(),
  firstSeen: timestamp('first_seen', { withTimezone: true }).notNull(),
  lastSeen: timestamp('last_seen', { withTimezone: true }).notNull(),
  evidenceItems: integer('evidence_items').notNull(),
  evidence24h: integer('evidence_24h').notNull(),
  independentSources: integer('independent_sources').notNull(),
  bucket: text('bucket').notNull(),
}).as(sql`
  WITH sourced AS (
    SELECT si.story_id, si.kind, si.added_at,
           COALESCE('news:' || n.origin, 'reddit:' || sp.name, 'reddit:' || sc.name,
                    'twitter:' || t.author, '4chan:' || ch.board) AS source
    FROM story_items si
    LEFT JOIN news_articles n ON n.id = si.news_article_id
    LEFT JOIN reddit_posts p ON p.id = si.reddit_post_id
    LEFT JOIN reddit_subreddits sp ON sp.id = p.subreddit_id
    LEFT JOIN reddit_comments c ON c.id = si.reddit_comment_id
    LEFT JOIN reddit_posts pc ON pc.id = c.post_id
    LEFT JOIN reddit_subreddits sc ON sc.id = pc.subreddit_id
    LEFT JOIN tweets t ON t.id = si.tweet_id
    LEFT JOIN chan_posts ch ON ch.id = si.chan_post_id
  ),
  per_story AS (
    SELECT story_id,
           count(*) FILTER (WHERE kind = 'evidence')::int AS evidence_items,
           count(*) FILTER (WHERE kind = 'evidence' AND added_at > now() - interval '24 hours')::int AS evidence_24h,
           count(DISTINCT source) FILTER (WHERE kind = 'evidence')::int AS independent_sources
    FROM sourced GROUP BY story_id
  )
  SELECT ss.scope, s.id AS story_id, s.title, s.summary, ss.relevance, ss.ref, ss.added_at,
         s.first_seen, s.last_seen, ps.evidence_items, ps.evidence_24h, ps.independent_sources,
         CASE
           WHEN ss.added_at <= now() - interval '24 hours' AND ps.evidence_24h = 0 THEN 'quiet'
           WHEN ps.independent_sources < 2 THEN 'weak'
           WHEN ss.added_at > now() - interval '24 hours' AND NOT s.is_baseline THEN 'new'
           ELSE 'moved'
         END AS bucket
  FROM story_scopes ss
  JOIN stories s ON s.id = ss.story_id
  JOIN per_story ps ON ps.story_id = s.id
  WHERE s.status = 'open' AND s.merged_into IS NULL
`);
