// Asks: a question put to the tweets of a list (docs/designs/twitter-ask.html). One call does one slice of the oldest ask that a worker
// does not hold: a few batches of the filter, or the summary. The ask row is the state (status, lease) and ask_items are the progress, so
// a worker that dies loses at most the slice it was in, and the next one goes on from the rows that are judged.
import { client as sql } from '../../store/db';
import { mapLimited } from '../../collect/_shared/util';
import { ASK, EFFORT, LIMITS, MODELS, PROMPTS } from '../config';
import { loadItems, loadPrompt, type Item } from '../items';
import { cleanCitations, FilterAnswer, renderTweets, SummaryAnswer, summaryNote } from '../lib/ask';
import { isAnswerError } from '../lib/llm-error';
import { callJson } from '../lib/openrouter';
import { overBudget, recordSpend } from '../lib/spend';

interface Ask {
  id: number;
  status: 'queued' | 'filtering' | 'summarizing';
  filterQuestion: string;
  summaryQuestion: string;
  attempts: number;
}

// The oldest ask no worker holds: a queued one, or one whose worker's lease ran out.
async function claim(owner: string): Promise<Ask | null> {
  const [ask] = await sql<Ask[]>`
    UPDATE ask_jobs SET lease_owner = ${owner}, lease_expires_at = now() + make_interval(secs => ${ASK.leaseSeconds})
    WHERE id = (
      SELECT id FROM ask_jobs
      WHERE status IN ('queued', 'filtering', 'summarizing') AND (lease_expires_at IS NULL OR lease_expires_at < now())
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id::int, status, filter_question AS "filterQuestion", summary_question AS "summaryQuestion", attempts`;
  return ask ?? null;
}

const release = (id: number, owner: string) =>
  sql`UPDATE ask_jobs SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ${id} AND lease_owner = ${owner}`;

// Returns how much work it did (0 = nothing to do, or over budget: the caller waits). A provider failure is thrown, after what
// was done is saved: the loop logs it and waits, and nothing is counted against the ask.
export async function asksOnce(owner: string, dailyCapUsd?: number): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const ask = await claim(owner);
  if (!ask) return 0;
  try {
    if (ask.status === 'queued')
      await sql`UPDATE ask_jobs SET status = 'filtering' WHERE id = ${ask.id} AND status = 'queued'`;
    const judged = await filterSlice(ask, owner);
    if (judged !== null) return Math.max(judged, 1);
    await summarize(ask);
    return 1;
  } finally {
    await release(ask.id, owner);
  }
}

// A step went wrong in a way that is the ask's fault: count it, and fail the ask after ASK.maxAttempts in a row.
async function badStep(ask: Ask, message: string): Promise<void> {
  const [row] = await sql<{ attempts: number }[]>`
    UPDATE ask_jobs SET attempts = attempts + 1 WHERE id = ${ask.id} AND status IN ('filtering', 'summarizing') RETURNING attempts`;
  console.error(`[ask ${ask.id}] bad step ${row?.attempts ?? '?'} of ${ASK.maxAttempts}: ${message}`);
  if (row && row.attempts >= ASK.maxAttempts) {
    await sql`
      UPDATE ask_jobs SET status = 'failed', error = ${message.slice(0, 500)}, finished_at = now()
      WHERE id = ${ask.id} AND status IN ('filtering', 'summarizing')`;
  }
}

const addCost = (id: number, usd: number) =>
  sql`UPDATE ask_jobs SET cost_usd = cost_usd + ${usd.toFixed(6)} WHERE id = ${id}`;

// A few batches of tweets in parallel. Null when no tweet is left to judge (the summary is next); otherwise how many were judged.
async function filterSlice(ask: Ask, owner: string): Promise<number | null> {
  const ids = (
    await sql<{ id: string }[]>`
      SELECT tweet_id::text AS id FROM ask_items WHERE ask_id = ${ask.id} AND pass IS NULL ORDER BY tweet_id LIMIT ${ASK.batch * LIMITS.concurrency}`
  ).map((r) => Number(r.id));
  if (!ids.length) return null;

  const items = await loadItems('tweet', ids);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const system = loadPrompt(PROMPTS.askFilter, { QUESTION: ask.filterQuestion.trim() });
  let cost = 0;
  const answered: { id: number; pass: boolean; reason: string }[] = [];
  let providerError: unknown = null;
  let answerError: string | null = null;

  // A tweet the source table no longer has can never be judged: close it, or the ask would wait for it for ever.
  const gone = ids.filter((id) => !byKey.has(`t${id}`));
  for (const id of gone) answered.push({ id, pass: false, reason: 'the tweet is no longer stored' });

  const batches: Item[][] = [];
  for (let i = 0; i < items.length; i += ASK.batch) batches.push(items.slice(i, i + ASK.batch));
  await mapLimited(batches, LIMITS.concurrency, async (batch) => {
    try {
      const answer = await callJson({
        model: MODELS.askFilter,
        effort: EFFORT.askFilter,
        system,
        user: renderTweets(batch),
        schema: FilterAnswer,
        schemaName: 'ask_filter',
        onUsage: async (u) => {
          cost += u.costUsd;
          await recordSpend('ask', MODELS.askFilter)(u);
        },
      });
      const wanted = new Set(batch.map((i) => i.key));
      for (const l of answer.labels) {
        if (!wanted.delete(l.id)) continue; // an id we did not ask about, or twice
        answered.push({ id: Number(l.id.slice(1)), pass: l.pass, reason: l.reason.slice(0, 300) });
      }
      // ids the model left out stay unjudged and come round again
    } catch (e) {
      if (isAnswerError(e)) answerError = (e as Error).message;
      else providerError ??= e;
    }
  });

  if (answered.length) {
    await sql`
      UPDATE ask_items i SET pass = (v.pass = 'yes'), reason = v.reason
      FROM unnest(${answered.map((a) => a.id)}::bigint[], ${answered.map((a) => (a.pass ? 'yes' : 'no'))}::text[], ${answered.map((a) => a.reason)}::text[]) AS v(id, pass, reason)
      WHERE i.ask_id = ${ask.id} AND i.tweet_id = v.id AND i.pass IS NULL`;
    await sql`
      UPDATE ask_jobs SET processed = s.p, passed = s.q
      FROM (SELECT count(*) FILTER (WHERE pass IS NOT NULL)::int AS p, count(*) FILTER (WHERE pass)::int AS q FROM ask_items WHERE ask_id = ${ask.id}) s
      WHERE id = ${ask.id}`;
  }
  if (cost) await addCost(ask.id, cost);

  if (providerError) throw providerError; // not the ask's fault: the loop waits and the lease is given back
  if (answerError) await badStep(ask, answerError);
  else if (!answered.length) await badStep(ask, 'the model judged none of the tweets it was given');
  else if (ask.attempts) await sql`UPDATE ask_jobs SET attempts = 0 WHERE id = ${ask.id}`;
  return answered.length;
}

// The one summary call over the newest passed tweets. Returns false when the ask was left for another try.
async function summarize(ask: Ask): Promise<boolean> {
  const moved =
    await sql`UPDATE ask_jobs SET status = 'summarizing' WHERE id = ${ask.id} AND status IN ('filtering', 'summarizing') RETURNING id`;
  if (!moved.length) return false; // cancelled while it was filtering

  const rows = await sql<{ id: string; reason: string | null }[]>`
    SELECT i.tweet_id::text AS id, i.reason FROM ask_items i JOIN tweets t ON t.id = i.tweet_id
    WHERE i.ask_id = ${ask.id} AND i.pass ORDER BY t.published_at DESC, t.id DESC LIMIT ${ASK.summaryMax}`;
  const [{ n: passed } = { n: 0 }] = await sql<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM ask_items WHERE ask_id = ${ask.id} AND pass`;

  const finish = (result: unknown, cost = 0) =>
    sql`
      UPDATE ask_jobs SET status = 'done', result = ${JSON.stringify(result)}::jsonb, finished_at = now(), error = NULL,
        cost_usd = cost_usd + ${cost.toFixed(6)}
      WHERE id = ${ask.id} AND status = 'summarizing'`;

  if (!rows.length) {
    await finish({
      summary: 'No tweet passed the filter, so there is nothing to summarize.',
      used: 0,
      passed: 0,
      sources: [],
    });
    return true;
  }

  const items = await loadItems(
    'tweet',
    rows.map((r) => Number(r.id)),
  );
  const order = new Map(rows.map((r, i) => [`t${r.id}`, i]));
  items.sort((a, b) => order.get(a.key)! - order.get(b.key)!);
  const reasons = new Map(rows.map((r) => [`t${r.id}`, r.reason ?? '']));
  let cost = 0;
  try {
    const answer = await callJson({
      model: MODELS.askSummary,
      effort: EFFORT.askSummary,
      system: loadPrompt(PROMPTS.askSummary, { QUESTION: ask.summaryQuestion.trim(), NOTE: summaryNote(passed) }),
      user: renderTweets(items, reasons),
      schema: SummaryAnswer,
      schemaName: 'ask_summary',
      onUsage: async (u) => {
        cost += u.costUsd;
        await recordSpend('ask', MODELS.askSummary)(u);
      },
    });
    const offered = new Set(items.map((i) => i.key));
    const { text, cited } = cleanCitations(answer.summary, offered);
    const byKey = new Map(items.map((i) => [i.key, i]));
    const urls = new Map(
      (
        await sql<
          { id: string; url: string | null }[]
        >`SELECT id::text, url FROM tweets WHERE id = ANY(${cited.map((k) => Number(k.slice(1)))}::bigint[])`
      ).map((r) => [`t${r.id}`, r.url]),
    );
    await finish(
      {
        summary: text,
        used: items.length,
        passed,
        sources: cited.map((k) => {
          const i = byKey.get(k)!;
          return {
            key: k,
            account: i.source.replace(/^@/, ''),
            url: urls.get(k) ?? null,
            publishedAt: i.publishedAt.toISOString(),
            text: i.text,
          };
        }),
      },
      cost,
    );
    return true;
  } catch (e) {
    if (cost) await addCost(ask.id, cost);
    if (!isAnswerError(e)) throw e;
    await badStep(ask, (e as Error).message);
    return false;
  }
}
