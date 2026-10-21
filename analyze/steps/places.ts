// The places of the kept items (docs/designs/map-places.md): reads the title and summary of items that passed stage 2 and have no places
// extracted yet, newest first, asks the cheap model which places below country level each names, and stores them.
//   idempotent  what is written is an INSERT ... ON CONFLICT DO NOTHING and a mark (places_at) that only a null can take, so two workers
//               that race do the work twice and nothing more: there is no lease, and one worker is the setting
//   marked      an item with no places is marked too, or it would be read again for ever
//   bad answer  an item the model skipped, or an answer that is not the schema, counts an attempt (places_attempts); after PLACES.maxAttempts
//               the item is left alone. The provider failing counts nothing: it is thrown, after what was done is saved
import { mapLimited } from '../../collect/_shared/util';
import { client as sql } from '../../store/db';
import { EFFORT, LIMITS, MODELS, PLACES, PROMPTS } from '../config';
import { loadPrompt } from '../items';
import { isAnswerError } from '../lib/llm-error';
import { callJson } from '../lib/openrouter';
import { cleanPlaces, placesPrompt, PlacesAnswer, type Place } from '../lib/places';
import { overBudget, recordSpend } from '../lib/spend';

interface Row {
  id: number;
  kind: string;
  title: string | null;
  summary: string;
}

// The kept items waiting for their places, newest first. enqueued_at (never before the publication) bounds how far back to look.
async function waiting(limit: number): Promise<Row[]> {
  return sql<Row[]>`
    SELECT q.id::int AS id, q.kind, q.summary,
           CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title
                       WHEN 'chan_post' THEN ch.thread_subject END AS title
    FROM analyzable_items q
    LEFT JOIN news_articles n ON n.id = q.news_article_id
    LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id
    LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
    LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
    WHERE q.state IN ('ready', 'reported') AND q.places_at IS NULL AND q.places_attempts < ${PLACES.maxAttempts}
      AND q.summary IS NOT NULL AND q.enqueued_at >= now() - make_interval(days => ${PLACES.lookbackDays})
    ORDER BY q.id DESC
    LIMIT ${limit}`;
}

// The places of the items of a batch, and the mark that says they are done, in one transaction.
async function save(done: { id: number; places: Place[] }[]): Promise<void> {
  if (!done.length) return;
  await sql.begin(async (tx) => {
    const rows = done.flatMap((d) =>
      d.places.map((p) => ({
        item_id: d.id,
        name: p.name,
        name_key: p.nameKey,
        kind: p.kind,
        country: p.country,
        role: p.role,
      })),
    );
    if (rows.length) await tx`INSERT INTO item_places ${tx(rows)} ON CONFLICT (item_id, name_key, kind) DO NOTHING`;
    await tx`UPDATE analyzable_items SET places_at = now(), places_prompt = ${PROMPTS.places} WHERE id = ANY(${done.map((d) => d.id)}::bigint[]) AND places_at IS NULL`;
  });
}

const badAnswer = (ids: number[]) =>
  sql`UPDATE analyzable_items SET places_attempts = places_attempts + 1 WHERE id = ANY(${ids}::bigint[]) AND places_at IS NULL`;

// One slice: up to LIMITS.concurrency calls in parallel. Returns how many items were done (0: nothing to do, or over budget: the caller
// waits). A provider failure is thrown after what was done is saved.
export async function placesOnce(dailyCapUsd?: number): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const rows = await waiting(PLACES.batch * LIMITS.concurrency);
  if (!rows.length) return 0;
  const batches: Row[][] = [];
  for (let i = 0; i < rows.length; i += PLACES.batch) batches.push(rows.slice(i, i + PLACES.batch));

  const system = loadPrompt(PROMPTS.places);
  let providerError: unknown = null;
  const counts = await mapLimited(batches, LIMITS.concurrency, async (batch) => {
    try {
      const out = await callJson({
        model: MODELS.places,
        system,
        user: placesPrompt(batch.map((r) => ({ id: r.id, kind: r.kind, title: r.title, summary: r.summary }))),
        schema: PlacesAnswer,
        schemaName: 'item_places',
        effort: EFFORT.places,
        maxTokens: 6000,
        onUsage: recordSpend('places', MODELS.places),
      });
      const answered = new Map(out.items.map((i) => [i.id, i.places]));
      const done = batch
        .filter((r) => answered.has(r.id))
        .map((r) => ({ id: r.id, places: cleanPlaces(answered.get(r.id)!) }));
      await save(done);
      const skipped = batch.filter((r) => !answered.has(r.id)).map((r) => r.id);
      if (skipped.length) {
        await badAnswer(skipped);
        console.error(`[places] ${skipped.length} of ${batch.length} items skipped by the model: attempt counted`);
      }
      return done.length;
    } catch (e) {
      if (isAnswerError(e)) {
        await badAnswer(batch.map((r) => r.id));
        console.error(`[places] ${batch.length} items: bad answer, attempt counted: ${(e as Error).message}`);
      } else {
        providerError ??= e; // the provider, or a bug: nothing is counted against the items
      }
      return 0;
    }
  });
  const total = counts.reduce((a, b) => a + b, 0);
  if (providerError) throw providerError;
  return Math.max(total, 1); // a slice of only bad answers still did work: the next slice reads the next items, not nothing
}
