// Early signals, a retrospective test (research, not part of the pipeline): for each country and day, show the model a sample of that country's Reddit
// comments of the 24 hours and what the daily report already has for it, and ask for leads (analyze/prompts/early-signals.v1.md). READ ONLY on the database;
// the answers and the exact inputs go to analyze/experiments/data/early-signals/<run>/ (git-ignored: it holds other people's text).
//   pnpm tsx analyze/experiments/early-signals.ts --countries BRA,CHL,UKR,TUR,PHL --from 2026-10-20 --days 10 --dry     builds the inputs, calls no model
//   pnpm tsx analyze/experiments/early-signals.ts --countries ... --from ... --days ...                                  the same, then calls the model
// FROZEN RULES (written down before any answer was read; change them and it is another run):
//   window     one UTC day [from + i, +1 day), by the comment's published_at; the country's subreddits are those with scope country:XXX.
//   comments   at least 40 characters, not [deleted]/[removed]; up to 300 per window: the 150 with the highest stage 1 score (score_1, the near misses that
//              the pipeline did not pass on), then 150 more by a fixed hash of the id (a reproducible random sample); each cut at 400 characters.
//   kept items the country's items that stage 2 kept (ready, reported), enqueued from two days before the window to its end, the 40 most important, each
//              as its id and the first 160 characters of its summary.
//   model      MODELS.review at effort medium; one call per window; prompt analyze/prompts/early-signals.v1.md.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { MODELS } from '../config';
import { loadPrompt } from '../items';
import { callJson } from '../lib/openrouter';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const countries = (arg('countries') ?? 'BRA,CHL,UKR,TUR,PHL').split(',');
const from = arg('from') ?? '2026-10-20';
const days = Number(arg('days') ?? 10);
const dry = process.argv.includes('--dry');
const PROMPT = 'early-signals.v1';
const EFFORT = 'medium' as const;
const PER_HALF = 150;
const CLIP = 400;
const KEPT_MAX = 40;

const Lead = z.object({
  headline: z.string(),
  summary: z.string(),
  why_it_matters: z.string(),
  importance: z.number(),
  confidence: z.enum(['low', 'medium', 'high']),
  coverage: z.enum(['covered', 'related', 'new']),
  related_item_ids: z.array(z.number()),
  comment_ids: z.array(z.number()),
});
const Answer = z.object({ leads: z.array(Lead) });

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

const day = (i: number) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);

async function commentsFor(country: string, d: string): Promise<{ rows: Comment[]; total: number }> {
  const scope = `country:${country}`;
  const base = sql`
    FROM reddit_comments c
    JOIN reddit_posts p ON p.id = c.post_id
    JOIN reddit_subreddits s ON s.id = p.subreddit_id
    LEFT JOIN analyzable_items a ON a.reddit_comment_id = c.id
    WHERE s.scopes @> ARRAY[${scope}]::text[]
      AND c.published_at >= ${d}::date AND c.published_at < ${d}::date + 1
      AND length(btrim(c.body)) >= 40 AND btrim(c.body) NOT IN ('[deleted]', '[removed]')`;
  const cols = sql`c.id::int AS id, s.name AS sub, p.title AS post_title, left(btrim(c.body), ${CLIP}) AS text`;
  const [{ n }] = (await sql`SELECT count(*)::int AS n ${base}`) as unknown as [{ n: number }];
  const near = await sql<Comment[]>`SELECT ${cols} ${base} ORDER BY a.score_1 DESC NULLS LAST, c.id LIMIT ${PER_HALF}`;
  const have = near.map((r) => r.id);
  const rest = await sql<Comment[]>`
    SELECT ${cols} ${base} AND c.id <> ALL(${have}::bigint[]) ORDER BY md5(c.id::text), c.id LIMIT ${PER_HALF}`;
  return { rows: [...near, ...rest], total: n };
}

async function keptFor(country: string, d: string): Promise<Kept[]> {
  return sql<Kept[]>`
    SELECT a.id::int AS id, left(replace(a.summary, E'\n', ' '), 160) AS summary
    FROM analyzable_items a
    WHERE a.state IN ('ready', 'reported') AND a.summary IS NOT NULL AND a.scopes @> ARRAY[${`country:${country}`}]::text[]
      AND a.enqueued_at >= ${d}::date - 2 AND a.enqueued_at < ${d}::date + 1
    ORDER BY a.importance DESC NULLS LAST, a.id LIMIT ${KEPT_MAX}`;
}

const userText = (country: string, d: string, kept: Kept[], comments: Comment[]) =>
  [
    `COUNTRY: ${country}`,
    `WINDOW: ${d} 00:00 to 24:00 UTC`,
    '',
    'KEPT ITEMS:',
    kept.length ? kept.map((k) => `[${k.id}] ${k.summary}`).join('\n') : '(none)',
    '',
    'COMMENTS:',
    comments.map((c) => `[${c.id}] r/${c.sub} · post: ${c.post_title}\n${c.text.replace(/\s+/g, ' ')}`).join('\n\n'),
  ].join('\n');

const runId = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + (dry ? '-dry' : '');
const dir = new URL(`./data/early-signals/${runId}/`, import.meta.url);
mkdirSync(dir, { recursive: true });
const system = loadPrompt(PROMPT);
writeFileSync(
  new URL('manifest.json', dir),
  JSON.stringify(
    {
      prompt: PROMPT,
      promptSha256: createHash('sha256').update(system).digest('hex'),
      model: MODELS.review,
      effort: EFFORT,
      countries,
      from,
      days,
      perHalf: PER_HALF,
      clip: CLIP,
      keptMax: KEPT_MAX,
      dry,
    },
    null,
    1,
  ),
);

let usd = 0;
let calls = 0;
const summary: string[] = [];
for (const country of countries) {
  for (let i = 0; i < days; i++) {
    const d = day(i);
    const [{ rows, total }, kept] = await Promise.all([commentsFor(country, d), keptFor(country, d)]);
    const user = userText(country, d, kept, rows);
    const name = `${country}-${d}`;
    writeFileSync(new URL(`${name}.input.txt`, dir), user);
    let leads = -1;
    if (!dry && rows.length) {
      const out = await callJson({
        model: MODELS.review,
        system,
        user,
        schema: Answer,
        schemaName: 'early_signal_leads',
        effort: EFFORT,
        maxTokens: 8000,
        onUsage: (u) => {
          usd += u.costUsd;
          calls++;
        },
      });
      // Ids the model made up are dropped and counted, never kept.
      const cIds = new Set(rows.map((r) => r.id));
      const kIds = new Set(kept.map((k) => k.id));
      const clean = out.leads.map((l) => ({
        ...l,
        comment_ids: l.comment_ids.filter((x) => cIds.has(x)),
        related_item_ids: l.related_item_ids.filter((x) => kIds.has(x)),
        invented_ids:
          l.comment_ids.filter((x) => !cIds.has(x)).length + l.related_item_ids.filter((x) => !kIds.has(x)).length,
      }));
      writeFileSync(new URL(`${name}.leads.json`, dir), JSON.stringify(clean, null, 1));
      leads = clean.length;
    }
    summary.push(
      `${name}  comments in window ${total}, shown ${rows.length}, kept items ${kept.length}, ~${Math.round(user.length / 4)} tokens${leads >= 0 ? `, leads ${leads}` : ''}`,
    );
    console.log(summary.at(-1));
  }
}
console.log(
  `\n${dry ? 'Dry run: no model called.' : `${calls} calls, $${usd.toFixed(3)}`}  Output: analyze/experiments/data/early-signals/${runId}/`,
);
await sql.end();
