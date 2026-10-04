// Reading new items for a run, and the rules stage (no LLM).
import { readFileSync } from 'node:fs';
import { client as sql } from '../store/db';
import { LIMITS } from './config';

export type ItemKind = 'news_article' | 'reddit_post' | 'reddit_comment';

export interface Item {
  key: string; // short id shown to models: n<id>, p<id>, c<id>
  kind: ItemKind;
  id: number;
  source: string; // feed origin or r/<subreddit>
  title: string | null;
  text: string;
  author: string | null;
  lang: string | null;
  publishedAt: Date;
  collectedAt: Date;
  postKey?: string; // comments: the post they reply to
  postTitle?: string; // comments: that post's title, for context
}

// Which column of an exclusive arc (story_items, item_labels) points at this kind of item.
export const ARC_COLUMN: Record<ItemKind, 'news_article_id' | 'reddit_post_id' | 'reddit_comment_id'> = {
  news_article: 'news_article_id',
  reddit_post: 'reddit_post_id',
  reddit_comment: 'reddit_comment_id',
};
export const KEY_PREFIX: Record<ItemKind, string> = { news_article: 'n', reddit_post: 'p', reddit_comment: 'c' };

export const clip = (s: string | null | undefined, n = LIMITS.itemChars) =>
  !s ? '' : s.length > n ? `${s.slice(0, n)}…` : s;

export function loadPrompt(name: string, vars: Record<string, string> = {}): string {
  let text = readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), 'utf8');
  for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{{${k}}}`, v);
  return text;
}

// Raw rows come back with timestamps as text (see collect/reddit/jobs/posts.ts), hence the ::text and new Date().
interface Row {
  kind: ItemKind;
  id: string;
  source: string;
  title: string | null;
  body: string | null;
  author: string | null;
  lang: string | null;
  published_at: string;
  collected_at: string;
  post_id: string | null;
  post_title: string | null;
}

// Everything collected in (since, until], oldest first, at most `limit` items.
export async function readItems(since: Date, until: Date, limit: number, kinds: Set<string> | null = null): Promise<Item[]> {
  const want = (k: ItemKind) => !kinds || kinds.has(k);
  const rows = await sql<Row[]>`
    SELECT * FROM (
      SELECT 'news_article' AS kind, id::text, origin AS source, title, body, author, lang,
             published_at::text, collected_at::text, NULL AS post_id, NULL AS post_title
      FROM news_articles WHERE ${want('news_article')} AND collected_at > ${since.toISOString()}::timestamptz AND collected_at <= ${until.toISOString()}::timestamptz
      UNION ALL
      SELECT 'reddit_post', p.id::text, 'r/' || s.name, p.title, p.body, p.author, s.lang,
             p.published_at::text, p.collected_at::text, NULL, NULL
      FROM reddit_posts p JOIN reddit_subreddits s ON s.id = p.subreddit_id
      WHERE ${want('reddit_post')} AND p.collected_at > ${since.toISOString()}::timestamptz AND p.collected_at <= ${until.toISOString()}::timestamptz
      UNION ALL
      SELECT 'reddit_comment', c.id::text, 'r/' || s.name, NULL, c.body, c.author, s.lang,
             c.published_at::text, c.collected_at::text, p.id::text, p.title
      FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id JOIN reddit_subreddits s ON s.id = p.subreddit_id
      WHERE ${want('reddit_comment')} AND c.collected_at > ${since.toISOString()}::timestamptz AND c.collected_at <= ${until.toISOString()}::timestamptz
    ) items
    ORDER BY collected_at, kind, id
    LIMIT ${limit}`;
  return rows.map((r) => ({
    key: `${KEY_PREFIX[r.kind]}${r.id}`,
    kind: r.kind,
    id: Number(r.id),
    source: r.source,
    title: r.title,
    text: r.body ?? '',
    author: r.author,
    lang: r.lang,
    publishedAt: new Date(r.published_at),
    collectedAt: new Date(r.collected_at),
    postKey: r.post_id ? `p${r.post_id}` : undefined,
    postTitle: r.post_title ?? undefined,
  }));
}

// ── rules ───────────────────────────────────────────────────────────────

const SKIP_AUTHORS = new Set(['AutoModerator']);
const GONE = new Set(['[deleted]', '[removed]']);
const MIN_CHARS = 25;

// Why an item is skipped before any LLM sees it, or null to keep it.
export function ruleOut(item: Item): string | null {
  if (item.author && SKIP_AUTHORS.has(item.author)) return 'bot author';
  const body = item.text.trim();
  if (!item.title && GONE.has(body)) return 'deleted';
  const length = (item.title ?? '').length + (GONE.has(body) ? 0 : body.length);
  if (length < MIN_CHARS) return 'too short';
  return null;
}
