// Early signals, daily (docs/designs/early-signals.md): for a country and a UTC day, a model reads a sample of the country's Reddit comments and what the daily report
// already has for it, and writes leads: what commenters report that the report does not have yet. One window per slice.
//   windows     every country that has a subreddit with scope country:XXX, for each of the last SIGNALS.lookbackDays days that has ended and whose report hour has passed.
//               A window is looked at once per prompt: country_lead_runs says so, and a window with too few comments is marked as well (no model), so it is not counted again.
//   sample      SIGNALS.perHalf comments with the highest stage 1 score (the near misses the pipeline did not pass on), then as many by a fixed hash of the id: the same
//               rules as the first test run, which they were frozen for (docs/designs/early-signals.md).
//   a lead      with ids that are not in the input are kept without them; one with no comment of the input left, or that the model calls 'covered', is dropped.
//   idempotent  the leads of a window are replaced in one transaction, and the run row is written with them.
// A bad answer is set aside for this process (a restart tries again); the provider failing is thrown and nothing is saved.
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { EFFORT, MODELS, SIGNALS } from '../config';
import { loadPrompt } from '../items';
import { isAnswerError } from '../lib/llm-error';
import { callJson } from '../lib/openrouter';
import { overBudget, recordSpend } from '../lib/spend';

export const Lead = z.object({
  headline: z.string(),
  summary: z.string(),
  why_it_matters: z.string(),
  importance: z.number(),
  confidence: z.enum(['low', 'medium', 'high']),
  coverage: z.enum(['covered', 'related', 'new']),
  related_item_ids: z.array(z.number()),
  comment_ids: z.array(z.number()),
});
export const SignalsAnswer = z.object({ leads: z.array(Lead) });
export type SignalsAnswer = z.infer<typeof SignalsAnswer>;

interface Comment {
  id: number;
  sub: string;
  post_title: string;
  text: string;
}
interface Kept {
  id: number;
  summary: string;
}

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// The days that can be looked at now, newest first: ended, and past the report's hour.
export function dueDays(now: Date, lookback = SIGNALS.lookbackDays, hourUtc = SIGNALS.hourUtc): string[] {
  const out: string[] = [];
  const today = Date.parse(`${isoDay(now.getTime())}T00:00:00Z`);
  for (let i = 1; i <= lookback + 1; i++) {
    const day = today - i * DAY_MS;
    if (now.getTime() >= day + DAY_MS + hourUtc * 3_600_000 && out.length < lookback) out.push(isoDay(day));
  }
  return out;
}

async function countries(): Promise<string[]> {
  const rows = await sql<{ code: string }[]>`
    SELECT DISTINCT substr(sc, 9) AS code FROM reddit_subreddits s, unnest(s.scopes) sc WHERE sc LIKE 'country:%' ORDER BY 1`;
  return rows.map((r) => r.code);
}

const windowOf = (country: string, day: string) => sql`
  FROM reddit_comments c
  JOIN reddit_posts p ON p.id = c.post_id
  JOIN reddit_subreddits s ON s.id = p.subreddit_id
  LEFT JOIN analyzable_items a ON a.reddit_comment_id = c.id
  WHERE s.scopes @> ARRAY[${`country:${country}`}]::text[]
    AND c.published_at >= ${day}::date AND c.published_at < ${day}::date + 1
    AND length(btrim(c.body)) >= ${SIGNALS.minChars} AND btrim(c.body) NOT IN ('[deleted]', '[removed]')`;

async function commentsOf(country: string, day: string): Promise<{ rows: Comment[]; total: number }> {
  const base = windowOf(country, day);
  const cols = sql`c.id::int AS id, s.name AS sub, p.title AS post_title, left(btrim(c.body), ${SIGNALS.clipChars}) AS text`;
  const [t] = await sql<{ n: number }[]>`SELECT count(*)::int AS n ${base}`;
  const total = t?.n ?? 0;
  if (total < SIGNALS.minComments) return { rows: [], total };
  const near = await sql<
    Comment[]
  >`SELECT ${cols} ${base} ORDER BY a.score_1 DESC NULLS LAST, c.id LIMIT ${SIGNALS.perHalf}`;
  const have = near.map((r) => r.id);
  const rest = await sql<Comment[]>`
    SELECT ${cols} ${base} AND c.id <> ALL(${have}::bigint[]) ORDER BY md5(c.id::text), c.id LIMIT ${SIGNALS.perHalf}`;
  return { rows: [...near, ...rest], total };
}

async function keptOf(country: string, day: string): Promise<Kept[]> {
  return sql<Kept[]>`
    SELECT a.id::int AS id, left(replace(a.summary, E'\n', ' '), 160) AS summary
    FROM analyzable_items a
    WHERE a.state IN ('ready', 'reported') AND a.summary IS NOT NULL AND a.scopes @> ARRAY[${`country:${country}`}]::text[]
      AND a.enqueued_at >= ${day}::date - ${SIGNALS.keptDaysBefore}::int AND a.enqueued_at < ${day}::date + 1
    ORDER BY a.importance DESC NULLS LAST, a.id LIMIT ${SIGNALS.keptMax}`;
}

export const signalsInput = (country: string, day: string, kept: Kept[], comments: Comment[]): string =>
  [
    `COUNTRY: ${country}`,
    `WINDOW: ${day} 00:00 to 24:00 UTC`,
    '',
    'KEPT ITEMS:',
    kept.length ? kept.map((k) => `[${k.id}] ${k.summary}`).join('\n') : '(none)',
    '',
    'COMMENTS:',
    comments.map((c) => `[${c.id}] r/${c.sub} · post: ${c.post_title}\n${c.text.replace(/\s+/g, ' ')}`).join('\n\n'),
  ].join('\n');

// What is kept of the model's answer: no lead it calls covered, no id it was not shown, at most SIGNALS.maxLeads.
export function cleanLeads(raw: SignalsAnswer['leads'], commentIds: Set<number>, keptIds: Set<number>) {
  return raw
    .filter((l) => l.coverage !== 'covered')
    .map((l) => ({
      ...l,
      coverage: l.coverage as 'related' | 'new',
      importance: Math.min(10, Math.max(1, Math.round(l.importance))),
      comment_ids: [...new Set(l.comment_ids.filter((x) => commentIds.has(x)))],
      related_item_ids: [...new Set(l.related_item_ids.filter((x) => keptIds.has(x)))],
    }))
    .filter((l) => l.comment_ids.length > 0 && l.headline.trim() && l.summary.trim())
    .slice(0, SIGNALS.maxLeads);
}

// Windows this process gave up on after a bad answer. Not stored: a restart tries them again.
const skipped = new Set<string>();
export const forgetSkipped = (): void => skipped.clear();

// One slice: the next window that is due and not looked at yet. Returns 1 when it looked at one (made leads or not), 0 when there is nothing to do or the budget is used up.
export async function earlySignalsOnce(dailyCapUsd?: number, now = new Date()): Promise<number> {
  if (await overBudget(dailyCapUsd)) return 0;
  const days = dueDays(now);
  if (!days.length) return 0;
  const done = await sql<{ country: string; day: string }[]>`
    SELECT country, day::text AS day FROM country_lead_runs WHERE prompt = ${SIGNALS.prompt} AND day = ANY(${days}::text[]::date[])`;
  const had = new Set(done.map((r) => `${r.country}/${r.day}`));
  const pending = (await countries()).flatMap((country) => days.map((day) => ({ country, day })));
  const next = pending.find((w) => !had.has(`${w.country}/${w.day}`) && !skipped.has(`${w.country}/${w.day}`));
  if (!next) return 0;
  const { country, day } = next;

  const { rows, total } = await commentsOf(country, day);
  if (!rows.length) {
    await sql`
      INSERT INTO country_lead_runs (country, day, prompt, model, comments, shown, leads)
      VALUES (${country}, ${day}, ${SIGNALS.prompt}, '', ${total}, 0, 0) ON CONFLICT DO NOTHING`;
    return 1;
  }
  const kept = await keptOf(country, day);
  let cost = 0;
  let out: SignalsAnswer;
  try {
    out = await callJson({
      model: MODELS.signals,
      system: loadPrompt(SIGNALS.prompt),
      user: signalsInput(country, day, kept, rows),
      schema: SignalsAnswer,
      schemaName: 'early_signal_leads',
      effort: EFFORT.signals,
      maxTokens: 8000,
      onUsage: async (u) => {
        cost += u.costUsd;
        await recordSpend('signals', MODELS.signals)(u);
      },
    });
  } catch (e) {
    if (!isAnswerError(e)) throw e;
    skipped.add(`${country}/${day}`);
    console.error(`[signals] ${country} ${day}: bad answer, set aside until a restart`);
    return 0;
  }
  const leads = cleanLeads(out.leads, new Set(rows.map((r) => r.id)), new Set(kept.map((k) => k.id)));
  await sql.begin(async (tx) => {
    await tx`DELETE FROM country_leads WHERE country = ${country} AND day = ${day}::date AND prompt = ${SIGNALS.prompt}`;
    for (const [i, l] of leads.entries()) {
      await tx`
        INSERT INTO country_leads (country, day, prompt, position, headline, summary, why_it_matters, importance, confidence, coverage, related_item_ids, comment_ids)
        VALUES (${country}, ${day}, ${SIGNALS.prompt}, ${i}, ${l.headline}, ${l.summary}, ${l.why_it_matters}, ${l.importance}, ${l.confidence}, ${l.coverage},
                ${l.related_item_ids}::bigint[], ${l.comment_ids}::bigint[])`;
    }
    await tx`
      INSERT INTO country_lead_runs (country, day, prompt, model, comments, shown, leads, cost_usd)
      VALUES (${country}, ${day}, ${SIGNALS.prompt}, ${MODELS.signals}, ${total}, ${rows.length}, ${leads.length}, ${cost.toFixed(6)})
      ON CONFLICT (country, day, prompt) DO UPDATE SET model = EXCLUDED.model, comments = EXCLUDED.comments, shown = EXCLUDED.shown,
        leads = EXCLUDED.leads, cost_usd = EXCLUDED.cost_usd, created_at = now()`;
  });
  return 1;
}
