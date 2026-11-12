// Event lookups (docs/designs/event-lookup.md): an analyst describes an event that just happened; this finds what the kept items say about it and
// has one model write the answer. Steps: embed the description; take the kept items of the last days nearest to it by meaning (their stored
// vectors) and best matching it by words (names and places, which a vector can miss); merge the two; one model call reads them and writes the
// answer. The lookup row is the state (status, lease); a worker that dies loses at most the lookup in hand, which the next one takes over.
import { client as sql } from '../../store/db';
import { LOOKUP, MODELS, EFFORT, NOVELTY, PROMPTS } from '../config';
import { loadPrompt } from '../items';
import { embedTexts } from '../lib/embed';
import { isAnswerError } from '../lib/llm-error';
import {
  cleanCitations,
  type Found,
  type Hit,
  LookupAnswer,
  collapseCopies,
  mergeHits,
  renderFound,
  searchTerms,
  termsIn,
} from '../lib/lookup';
import { callJson } from '../lib/openrouter';
import { overBudget, recordSpend } from '../lib/spend';
import { itemLinks } from './report';

interface Lookup {
  id: number;
  description: string;
  days: number;
  attempts: number;
}

// The oldest lookup no worker holds: a queued one, or one whose worker's lease ran out.
async function claim(owner: string): Promise<Lookup | null> {
  const [row] = await sql<Lookup[]>`
    UPDATE lookups SET status = 'working', lease_owner = ${owner}, lease_expires_at = now() + make_interval(secs => ${LOOKUP.leaseSeconds})
    WHERE id = (
      SELECT id FROM lookups
      WHERE status IN ('queued', 'working') AND (lease_expires_at IS NULL OR lease_expires_at < now())
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id::int, description, days::int, attempts::int`;
  return row ?? null;
}

const release = (id: number, owner: string) =>
  sql`UPDATE lookups SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ${id} AND lease_owner = ${owner}`;

// Returns how much work it did (0 = nothing to do, or over budget: the caller waits). A provider failure is thrown after the lease is given
// back: the loop logs it and waits, and nothing is counted against the lookup.
export async function lookupsOnce(owner: string, dailyCapUsd?: number): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const lookup = await claim(owner);
  if (!lookup) return 0;
  try {
    await run(lookup);
    return 1;
  } finally {
    await release(lookup.id, owner);
  }
}

// A step went wrong in a way that is the lookup's fault: count it, and fail the lookup after LOOKUP.maxAttempts in a row.
async function badStep(lookup: Lookup, message: string): Promise<void> {
  const [row] = await sql<{ attempts: number }[]>`
    UPDATE lookups SET attempts = attempts + 1 WHERE id = ${lookup.id} AND status = 'working' RETURNING attempts::int`;
  console.error(`[lookup ${lookup.id}] bad step ${row?.attempts ?? '?'} of ${LOOKUP.maxAttempts}: ${message}`);
  if (row && row.attempts >= LOOKUP.maxAttempts)
    await sql`
      UPDATE lookups SET status = 'failed', error = ${message.slice(0, 500)}, finished_at = now()
      WHERE id = ${lookup.id} AND status = 'working'`;
}

// The nearest kept items by meaning, closest first.
async function byMeaning(vector: number[], days: number): Promise<{ id: number; similarity: number }[]> {
  const v = JSON.stringify(vector);
  return sql<{ id: number; similarity: number }[]>`
    SELECT e.item_id::int AS id, (1 - (e.embedding <=> ${v}::vector))::float8 AS similarity
    FROM item_embeddings e
    WHERE e.pool = 'kept' AND e.model = ${NOVELTY.model} AND e.published_at >= now() - make_interval(days => ${days})
    ORDER BY e.embedding <=> ${v}::vector
    LIMIT ${LOOKUP.vectorTake}`;
}

// The kept items whose title or summary contain any of the terms, best matching first. The terms are letters and digits only (searchTerms),
// so joining them into a tsquery cannot make it say anything else.
async function byWords(terms: string[], days: number): Promise<number[]> {
  if (!terms.length) return [];
  const query = terms.join(' | ');
  const rows = await sql<{ id: number }[]>`
    WITH q AS (SELECT to_tsquery('simple', ${query}) AS q)
    SELECT a.id::int AS id
    FROM item_embeddings e
    JOIN analyzable_items a ON a.id = e.item_id
    LEFT JOIN news_articles n ON n.id = a.news_article_id
    LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
    LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id, q
    WHERE e.pool = 'kept' AND e.model = ${NOVELTY.model} AND e.published_at >= now() - make_interval(days => ${days})
      AND a.summary IS NOT NULL
      AND to_tsvector('simple', coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary) @@ q.q
    ORDER BY ts_rank(to_tsvector('simple', coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary), q.q) DESC
    LIMIT ${LOOKUP.keywordTake}`;
  return rows.map((r) => r.id);
}

interface Detail {
  id: number;
  kind: string;
  summary: string;
  source: string;
  title: string | null;
  url: string | null;
  permalink: string | null;
  published_at: string;
  lang: string | null;
  similarity: number | null;
}

// What the model and the page need of each item: the source, the title, the summary and where to read it.
async function details(ids: number[], vector: number[]): Promise<Detail[]> {
  if (!ids.length) return [];
  return sql<Detail[]>`
    SELECT a.id::int AS id, a.kind, a.summary, (1 - (e.embedding <=> ${JSON.stringify(vector)}::vector))::float8 AS similarity,
      CASE a.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name WHEN 'reddit_comment' THEN 'r/' || cs.name
                  WHEN 'tweet' THEN '@' || coalesce(t.author, ta.username) WHEN 'chan_post' THEN '4chan/' || ch.board END AS source,
      CASE a.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN 'Comment on: ' || cp.title
                  WHEN 'chan_post' THEN CASE WHEN ch.is_op THEN ch.thread_subject ELSE 'Reply in: ' || ch.thread_subject END END AS title,
      CASE a.kind WHEN 'news_article' THEN n.url WHEN 'reddit_post' THEN p.url WHEN 'reddit_comment' THEN c.url
                  WHEN 'tweet' THEN t.url WHEN 'chan_post' THEN ch.url END AS url,
      CASE a.kind WHEN 'reddit_post' THEN p.permalink WHEN 'reddit_comment' THEN cp.permalink END AS permalink,
      coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at)::text AS published_at,
      CASE a.kind WHEN 'news_article' THEN n.lang WHEN 'reddit_post' THEN ps.lang WHEN 'reddit_comment' THEN cs.lang WHEN 'tweet' THEN t.lang END AS lang
    FROM analyzable_items a
    LEFT JOIN item_embeddings e ON e.item_id = a.id AND e.model = ${NOVELTY.model}
    LEFT JOIN news_articles n ON n.id = a.news_article_id
    LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id LEFT JOIN reddit_subreddits ps ON ps.id = p.subreddit_id
    LEFT JOIN reddit_comments c ON c.id = a.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
      LEFT JOIN reddit_subreddits cs ON cs.id = cp.subreddit_id
    LEFT JOIN tweets t ON t.id = a.tweet_id LEFT JOIN twitter_accounts ta ON ta.id = t.account_id
    LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id
    WHERE a.id = ANY(${ids}::bigint[]) AND a.summary IS NOT NULL`;
}

const KEY: Record<string, string> = {
  news_article: 'n',
  reddit_post: 'p',
  reddit_comment: 'c',
  tweet: 't',
  chan_post: 'x',
};

// The items to read, best first: the two searches, merged. Exported for the test.
export async function search(
  description: string,
  days: number,
  onUsage: (u: { costUsd: number; inputTokens: number; outputTokens: number }) => void | Promise<void>,
): Promise<Found[]> {
  const terms = searchTerms(description);
  const [vector] = await embedTexts([description], {
    model: NOVELTY.model,
    dimensions: NOVELTY.dimensions,
    onUsage,
  });
  const [near, worded] = await Promise.all([byMeaning(vector!, days), byWords(terms, days)]);
  const rows = new Map(
    (await details([...new Set([...near.map((n) => n.id), ...worded])], vector!)).map((r) => [r.id, r]),
  );
  const hit = (id: number): Hit | null => {
    const r = rows.get(id);
    return r ? { id, similarity: r.similarity, words: termsIn(terms, `${r.title ?? ''} ${r.summary}`) } : null;
  };
  const merged = mergeHits(
    near.map((n) => hit(n.id)).filter((h): h is Hit => !!h),
    worded.map(hit).filter((h): h is Hit => !!h),
    terms.length,
    Infinity,
  );
  const found = merged.map((h): Found => {
    const r = rows.get(h.id)!;
    const links = itemLinks(r.kind, r.kind === 'reddit_comment' ? (r.url ?? r.permalink) : r.url, r.permalink);
    return {
      key: `${KEY[r.kind]}${r.id}`,
      kind: r.kind,
      source: r.source ?? '',
      title: r.title,
      summary: r.summary,
      url: links.url,
      discussionUrl: links.discussionUrl,
      publishedAt: new Date(r.published_at).toISOString(),
      lang: r.lang,
      similarity: h.similarity === null ? null : Math.round(h.similarity * 1000) / 1000,
      copies: 1,
    };
  });
  return collapseCopies(found)
    .slice(0, LOOKUP.maxItems)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.key.localeCompare(b.key));
}

async function run(lookup: Lookup): Promise<void> {
  let cost = 0;
  const finish = (result: unknown, found: number) =>
    sql`
      UPDATE lookups SET status = 'done', result = ${JSON.stringify(result)}::jsonb, found = ${found}, finished_at = now(), error = NULL,
        cost_usd = cost_usd + ${cost.toFixed(6)}
      WHERE id = ${lookup.id} AND status = 'working'`;
  const addCost = () =>
    cost ? sql`UPDATE lookups SET cost_usd = cost_usd + ${cost.toFixed(6)} WHERE id = ${lookup.id}` : null;

  let items: Found[];
  try {
    items = await search(lookup.description, lookup.days, async (u) => {
      cost += u.costUsd;
      await recordSpend('ask', NOVELTY.model)(u);
    });
  } catch (e) {
    await addCost();
    if (!isAnswerError(e)) throw e;
    return badStep(lookup, (e as Error).message);
  }

  if (!items.length) {
    await finish({ summary: '## What we have\nNothing we have collected is about this event.', items: [] }, 0);
    return;
  }

  let spent = 0;
  try {
    const answer = await callJson({
      model: MODELS.askSummary,
      effort: EFFORT.askSummary,
      system: loadPrompt(PROMPTS.lookup, {
        EVENT: lookup.description.trim(),
        NOTE: `${items.length} items were found for the last ${lookup.days} ${lookup.days === 1 ? 'day' : 'days'}. Some may not be about the event.`,
      }),
      user: renderFound(items),
      schema: LookupAnswer,
      schemaName: 'lookup',
      onUsage: async (u) => {
        spent += u.costUsd;
        await recordSpend('ask', MODELS.askSummary)(u);
      },
    });
    cost += spent;
    const { text, cited } = cleanCitations(answer.summary, new Set(items.map((i) => i.key)));
    await finish({ summary: text, items: items.map((i) => ({ ...i, cited: cited.includes(i.key) })) }, items.length);
  } catch (e) {
    cost += spent;
    await addCost();
    if (!isAnswerError(e)) throw e;
    await badStep(lookup, (e as Error).message);
  }
}
