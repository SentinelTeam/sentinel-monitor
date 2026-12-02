// The novelty of the kept items (docs/designs/new-kind.md): embeds the title and summary of each item that passed stage 2 and has no vector yet,
// oldest first by publication, and scores each English one against the English items published before it: the closest earlier item and how
// similar it is. The first run is the backfill of the whole kept history; after it, a few items at a time as stage 2 keeps them.
//   one batch   a slice is one batch of NOVELTY.batch items, embedded, saved and scored in one transaction. Batches are taken in order and
//               one at a time, so that an item is scored against the earlier ones already saved (the score says what we knew when the item
//               was kept: an earlier item that is kept later is missed by those scored before it)
//   idempotent  vectors are INSERT ... ON CONFLICT DO NOTHING and a score is written once, so two workers that race do the work twice and
//               nothing more: there is no lease, and one worker is the setting
//   all items   every kept item is embedded, English or not; only English ones are scored (the others wait for the language question)
//   bad answer  a batch the service answered with something unusable (a missing vector) is set aside for this process (`skipped`) and logged;
//               the provider failing is thrown and counts nothing
import { client as sql } from '../../store/db';
import type { EmbeddingPool } from '../../store/schema/novelty';
import { NOVELTY } from '../config';
import { embedTexts } from '../lib/embed';
import { isEnglish } from '../lib/english';
import { isAnswerError } from '../lib/llm-error';
import { overBudget, recordSpend } from '../lib/spend';

interface Row {
  id: number;
  title: string | null;
  summary: string; // of an unwatched post: its body, as written
  published_at: string; // as text: a Date would drop the microseconds, and equal times are ordered by id
}

// What is embedded for an item: its title, when it has one, and the stage 2 summary.
export const noveltyText = (title: string | null, summary: string): string =>
  `${title ? `${title}. ` : ''}${summary}`.slice(0, NOVELTY.itemChars);

// Ids this process gave up on after a bad answer. Not stored: a restart tries them again.
const skipped = new Set<number>();
// What a restart does; the tests use it.
export const forgetSkipped = (): void => skipped.clear();

// The next kept items without a vector, oldest first. embedded_at IS NULL is what makes it quick: it is the condition of the small index
// analyzable_items_embed_idx, so only the items still waiting are joined and sorted. NOT EXISTS stays as the check against the vectors themselves.
async function waiting(limit: number): Promise<Row[]> {
  return sql<Row[]>`
    SELECT q.id::int AS id, q.summary, coalesce(n.title, p.title) AS title,
           coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at)::text AS published_at
    FROM analyzable_items q
    LEFT JOIN news_articles n ON n.id = q.news_article_id
    LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id
    LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id
    LEFT JOIN tweets t ON t.id = q.tweet_id
    LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
    WHERE q.state IN ('ready', 'reported') AND q.summary IS NOT NULL AND q.embedded_at IS NULL
      AND q.id <> ALL(${[...skipped]}::bigint[])
      AND NOT EXISTS (SELECT 1 FROM item_embeddings e WHERE e.item_id = q.id AND e.model = ${NOVELTY.model})
    ORDER BY 4, q.id
    LIMIT ${limit}`;
}

// The next posts of unwatched subreddits without a vector, oldest first: set aside by the enqueue rule ('unwatched'), never judged by a model.
// Only while today's quota is not used up (NOVELTY.unwatched.perDay).
async function waitingUnwatched(limit: number): Promise<Row[]> {
  const [today] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM item_embeddings
    WHERE pool = 'unwatched' AND created_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`;
  const room = NOVELTY.unwatched.perDay - (today?.n ?? 0);
  if (room <= 0) return [];
  return sql<Row[]>`
    SELECT q.id::int AS id, p.title, coalesce(p.body, '') AS summary, p.published_at::text AS published_at
    FROM analyzable_items q JOIN reddit_posts p ON p.id = q.reddit_post_id
    WHERE q.state = 'skipped' AND q.skip_reason = 'unwatched'
      AND q.id <> ALL(${[...skipped]}::bigint[])
      AND NOT EXISTS (SELECT 1 FROM item_embeddings e WHERE e.item_id = q.id AND e.model = ${NOVELTY.model})
    ORDER BY p.published_at, q.id
    LIMIT ${Math.min(limit, room)}`;
}

// The next first posts of 4chan threads without a vector, oldest first, from the last NOVELTY.chan.lookbackDays days. Every one counts whatever stage 1
// made of it (almost all were rejected: that is why this exists): no model judges them. Replies are left out, they are short and mostly noise.
// Only while today's quota is not used up (NOVELTY.chan.perDay).
async function waitingChan(limit: number): Promise<Row[]> {
  const [today] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM item_embeddings
    WHERE pool = 'chan' AND created_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`;
  const room = NOVELTY.chan.perDay - (today?.n ?? 0);
  if (room <= 0) return [];
  return sql<Row[]>`
    SELECT q.id::int AS id, ch.thread_subject AS title, coalesce(ch.body, '') AS summary, ch.published_at::text AS published_at
    FROM analyzable_items q JOIN chan_posts ch ON ch.id = q.chan_post_id
    WHERE ch.is_op AND ch.published_at > now() - make_interval(days => ${NOVELTY.chan.lookbackDays})
      AND length(coalesce(ch.thread_subject, '') || coalesce(ch.body, '')) >= 25
      AND q.id <> ALL(${[...skipped]}::bigint[])
      AND NOT EXISTS (SELECT 1 FROM item_embeddings e WHERE e.item_id = q.id AND e.model = ${NOVELTY.model})
    ORDER BY ch.published_at, q.id
    LIMIT ${Math.min(limit, room)}`;
}

// One slice: one batch. Returns how many items were embedded (0: nothing to do, or over budget: the caller waits). A provider failure is
// thrown and nothing of the batch is saved.
export async function noveltyOnce(dailyCapUsd?: number): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  // The kept items first: the flag on them is what the page shows, and they are few. Then 4chan's thread openers, then the unwatched posts.
  let pool: EmbeddingPool = 'kept';
  let rows = await waiting(NOVELTY.batch);
  if (!rows.length && NOVELTY.chan.enabled) {
    pool = 'chan';
    rows = await waitingChan(NOVELTY.batch);
  }
  if (!rows.length && NOVELTY.unwatched.enabled) {
    pool = 'unwatched';
    rows = await waitingUnwatched(NOVELTY.batch);
  }
  if (!rows.length) return 0;

  const texts = rows.map((r) => noveltyText(r.title, r.summary));
  let vectors: number[][];
  try {
    vectors = await embedTexts(texts, {
      model: NOVELTY.model,
      dimensions: NOVELTY.dimensions,
      onUsage: recordSpend('novelty', NOVELTY.model),
    });
  } catch (e) {
    if (!isAnswerError(e)) throw e; // the provider, or a bug: nothing is blamed on the items
    for (const r of rows) skipped.add(r.id);
    console.error(`[novelty] ${rows.length} items: bad answer, set aside until a restart: ${(e as Error).message}`);
    return rows.length;
  }

  await sql.begin(async (tx) => {
    const stored = rows.map((r, i) => ({
      item_id: r.id,
      model: NOVELTY.model,
      embedding: JSON.stringify(vectors[i]),
      english: isEnglish(texts[i] as string),
      pool,
      published_at: r.published_at,
    }));
    await tx`INSERT INTO item_embeddings ${tx(stored)} ON CONFLICT (item_id, model) DO NOTHING`;
    // Marked on the item too, whatever the pool: that is what waiting() reads.
    await tx`UPDATE analyzable_items SET embedded_at = now() WHERE id = ANY(${rows.map((r) => r.id)}::bigint[]) AND embedded_at IS NULL`;
    // The closest English item published before each English one of the batch (equal times are ordered by id, as everywhere), the batch's
    // own earlier items included because they were just saved. Among the kept items' vectors, and for a 4chan opener also among the earlier
    // openers of the last NOVELTY.chan.compareDays days (a thread that comes back every day is not new on the fourth day). Similarity is 1 minus the cosine distance, kept inside [-1, 1] against rounding, and empty when there is no earlier item (GREATEST and LEAST skip a NULL, so that case is spelled out).
    await tx`
      INSERT INTO item_novelty (item_id, model, nearest_item_id, similarity)
      SELECT e.item_id, e.model, nb.item_id,
             CASE WHEN nb.item_id IS NULL THEN NULL ELSE LEAST(1, GREATEST(-1, 1 - nb.dist)) END
      FROM item_embeddings e
      LEFT JOIN LATERAL (
        SELECT e2.item_id, e2.embedding <=> e.embedding AS dist
        FROM item_embeddings e2
        WHERE e2.model = e.model AND e2.english AND (e2.published_at, e2.item_id) < (e.published_at, e.item_id)
          AND (e2.pool = 'kept' OR (e.pool = 'chan' AND e2.pool = 'chan' AND e2.published_at > e.published_at - make_interval(days => ${NOVELTY.chan.compareDays})))
        ORDER BY e2.embedding <=> e.embedding
        LIMIT 1
      ) nb ON true
      WHERE e.model = ${NOVELTY.model} AND e.english AND e.item_id = ANY(${rows.map((r) => r.id)}::bigint[])
      ON CONFLICT (item_id) DO NOTHING`;
    if (pool === 'unwatched')
      await promote(
        tx,
        rows.map((r) => r.id),
      );
  });
  return rows.length;
}

// The most novel posts of a scored batch of unwatched ones go to stage 1 (state pending_1), at most NOVELTY.unwatched.promoteMaxPerBatch of them,
// and only those under NOVELTY_PROMOTE_BELOW; without that setting none does. Their raw-text vector and score are deleted: the vector of
// a raw post is not comparable with the summaries the kept items are embedded from, so once stage 2 keeps one, this worker embeds its summary
// like any kept item and the flag is worked out from that.
async function promote(tx: Parameters<Parameters<typeof sql.begin>[1]>[0], ids: number[]): Promise<void> {
  const below = NOVELTY.unwatched.promoteBelow;
  if (below === null || !Number.isFinite(below)) return;
  const picked = await tx<{ id: number }[]>`
    UPDATE analyzable_items SET state = 'pending_1', skip_reason = NULL, embedded_at = NULL, updated_at = now()
    WHERE id IN (
      SELECT n.item_id FROM item_novelty n
      JOIN analyzable_items q ON q.id = n.item_id
      WHERE n.item_id = ANY(${ids}::bigint[]) AND n.model = ${NOVELTY.model} AND n.similarity < ${below}
        AND q.state = 'skipped' AND q.skip_reason = 'unwatched'
      ORDER BY n.similarity
      LIMIT ${NOVELTY.unwatched.promoteMaxPerBatch})
    RETURNING id::int AS id`;
  if (!picked.length) return;
  const gone = picked.map((p) => p.id);
  await tx`DELETE FROM item_novelty WHERE item_id = ANY(${gone}::bigint[])`;
  await tx`DELETE FROM item_embeddings WHERE item_id = ANY(${gone}::bigint[])`;
  console.log(`[novelty] ${picked.length} posts of unwatched subreddits go to stage 1`);
}
