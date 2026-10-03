import { sql } from 'drizzle-orm';
import { bigint, pgView, text, timestamp } from 'drizzle-orm/pg-core';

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
